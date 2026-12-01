import crypto from "crypto";
import path from "path";
import { NextRequest } from "next/server";
import { timingSafeCompare } from "./security";

export const PRIVATE_VIDEOS_DIR = path.join(process.cwd(), "private_videos");
export const VIDEO_STREAM_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB encrypted chunks
export const VIDEO_SESSION_TTL_MS = 10 * 60 * 1000; // 10-minute ephemeral ticket window

const DOWNLOADER_UA_PATTERNS = [
  "yt-dlp",
  "youtube-dl",
  "ffmpeg",
  "ffprobe",
  "curl/",
  "wget/",
  "aria2",
  "savefrom",
  "snapsave",
  "y2mate",
  "9xbuddy",
  "keepvid",
  "loader.to",
  "ssyoutube",
  "python-requests",
  "python-urllib",
  "aiohttp",
  "httpx",
  "scrapy",
  "go-http-client",
  "libwww-perl",
  "postman",
  "insomnia",
  "axios/",
  "node-fetch",
  "undici",
  "idm",
  "fdm",
  "internet download manager"
];

function getVaultSecret(): string {
  return (
    process.env.VIDEO_VAULT_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    "aston-holidays-protected-video-vault-2026-hmac-key"
  );
}

export function hashUserAgent(ua: string | null): string {
  return crypto
    .createHash("sha256")
    .update((ua || "unknown").trim())
    .digest("hex")
    .slice(0, 24);
}

export function isDownloaderToolRequest(req: NextRequest): { blocked: boolean; reason?: string } {
  const ua = (req.headers.get("user-agent") || "").toLowerCase();
  if (!ua || ua.length < 10) {
    return { blocked: true, reason: "Missing or invalid browser User-Agent" };
  }

  for (const pattern of DOWNLOADER_UA_PATTERNS) {
    if (ua.includes(pattern)) {
      return { blocked: true, reason: `Blocked downloader/scraper agent (${pattern})` };
    }
  }

  // Block external cross-site requests (e.g. external grabbers / SaveFrom iframe/fetch)
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin") {
    return { blocked: true, reason: `Cross-site request rejected (${secFetchSite})` };
  }

  // Verify Referer / Origin exact host match if provided
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  if (host) {
    if (origin) {
      try {
        if (new URL(origin).host.toLowerCase() !== host) {
          return { blocked: true, reason: "External origin blocked" };
        }
      } catch {
        return { blocked: true, reason: "Invalid origin header" };
      }
    }
    if (referer) {
      try {
        if (new URL(referer).host.toLowerCase() !== host) {
          return { blocked: true, reason: "External referer blocked" };
        }
      } catch {
        return { blocked: true, reason: "Invalid referer header" };
      }
    }
  }

  return { blocked: false };
}

export interface SignedPlaybackSession {
  ticket: string;
  cookieName: string;
  cookieValue: string;
  keyB64: string;
  cipher: "aes-256-gcm" | "sha256-ctr";
  expiresAt: number;
}

interface TicketPayload {
  sid: string; // shareId
  exp: number; // expiry ms
  ua: string; // user-agent hash
  ch: string; // cookie token sha256 hash
  kh: string; // ephemeral 32-byte key hex
  c: "aes-256-gcm" | "sha256-ctr";
}

export function getVideoCookieName(shareId: string): string {
  const safe = shareId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `aston_vp_${safe}`;
}

export function createPlaybackSession(
  shareId: string,
  userAgent: string | null,
  cipher: "aes-256-gcm" | "sha256-ctr"
): SignedPlaybackSession {
  const secret = getVaultSecret();
  const cookieToken = crypto.randomBytes(24).toString("base64url");
  const cookieSig = crypto
    .createHmac("sha256", secret)
    .update(`${shareId}:${cookieToken}`)
    .digest("base64url");
  const cookieValue = `${cookieToken}.${cookieSig}`;

  const keyBuf = crypto.randomBytes(32);
  const payload: TicketPayload = {
    sid: shareId,
    exp: Date.now() + VIDEO_SESSION_TTL_MS,
    ua: hashUserAgent(userAgent),
    ch: crypto.createHash("sha256").update(cookieToken).digest("hex").slice(0, 24),
    kh: keyBuf.toString("hex"),
    c: cipher
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const ticketSig = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  return {
    ticket: `${payloadB64}.${ticketSig}`,
    cookieName: getVideoCookieName(shareId),
    cookieValue,
    keyB64: keyBuf.toString("base64"),
    cipher,
    expiresAt: payload.exp
  };
}

export function verifyPlaybackTicket(
  req: NextRequest,
  shareId: string,
  ticket: string | null
): {
  valid: boolean;
  reason?: string;
  keyBuf?: Buffer;
  cipher?: "aes-256-gcm" | "sha256-ctr";
} {
  if (!ticket || !ticket.includes(".")) {
    return { valid: false, reason: "Missing playback ticket" };
  }

  const secret = getVaultSecret();
  const [payloadB64, providedSig] = ticket.split(".");
  if (!payloadB64 || !providedSig) {
    return { valid: false, reason: "Malformed playback ticket" };
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  if (!timingSafeCompare(providedSig, expectedSig)) {
    return { valid: false, reason: "Invalid ticket signature" };
  }

  let payload: TicketPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "Corrupted playback ticket" };
  }

  if (payload.sid !== shareId) {
    return { valid: false, reason: "Ticket bound to a different video" };
  }

  if (Date.now() > payload.exp) {
    return { valid: false, reason: "Playback ticket expired" };
  }

  const currentUaHash = hashUserAgent(req.headers.get("user-agent"));
  if (!timingSafeCompare(payload.ua, currentUaHash)) {
    return { valid: false, reason: "Browser fingerprint mismatch" };
  }

  // Verify HttpOnly session cookie binding
  const cookieName = getVideoCookieName(shareId);
  const rawCookie = req.cookies.get(cookieName)?.value;
  if (!rawCookie || !rawCookie.includes(".")) {
    return { valid: false, reason: "Missing playback session cookie" };
  }

  const [cookieToken, cookieSig] = rawCookie.split(".");
  const expectedCookieSig = crypto
    .createHmac("sha256", secret)
    .update(`${shareId}:${cookieToken}`)
    .digest("base64url");

  if (!timingSafeCompare(cookieSig, expectedCookieSig)) {
    return { valid: false, reason: "Invalid playback session cookie" };
  }

  const cookieHash = crypto.createHash("sha256").update(cookieToken).digest("hex").slice(0, 24);
  if (!timingSafeCompare(payload.ch, cookieHash)) {
    return { valid: false, reason: "Ticket-cookie binding mismatch" };
  }

  return {
    valid: true,
    keyBuf: Buffer.from(payload.kh, "hex"),
    cipher: payload.c
  };
}

export function encryptVideoChunk(
  plainBuffer: Buffer,
  keyBuf: Buffer,
  chunkIndex: number,
  cipherMode: "aes-256-gcm" | "sha256-ctr"
): Buffer {
  if (cipherMode === "aes-256-gcm") {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, iv);
    const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, encrypted, tag]);
  }

  // Deterministic SHA-256 CTR stream cipher (fallback for non-HTTPS LAN access)
  const out = Buffer.allocUnsafe(plainBuffer.length);
  const header = Buffer.allocUnsafe(keyBuf.length + 8);
  keyBuf.copy(header, 0);
  header.writeUInt32BE(chunkIndex >>> 0, keyBuf.length);

  let offset = 0;
  let blockIndex = 0;
  while (offset < plainBuffer.length) {
    header.writeUInt32BE(blockIndex >>> 0, keyBuf.length + 4);
    const keystream = crypto.createHash("sha256").update(header).digest();
    const blockEnd = Math.min(offset + 32, plainBuffer.length);
    for (let i = offset; i < blockEnd; i++) {
      out[i] = plainBuffer[i] ^ keystream[i - offset];
    }
    offset = blockEnd;
    blockIndex++;
  }
  return out;
}
