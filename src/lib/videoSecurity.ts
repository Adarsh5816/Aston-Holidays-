import crypto from "crypto";
import path from "path";
import { NextRequest } from "next/server";
import { resolveSafePath, timingSafeCompare } from "./security";

export const PRIVATE_VIDEOS_DIR = path.join(process.cwd(), "private_videos");
export const VIDEO_STREAM_CHUNK_SIZE = 1024 * 1024; // 1 MB encrypted chunks for fast startup
export const VIDEO_SESSION_TTL_MS = 10 * 60 * 1000; // 10-minute ephemeral ticket window

declare global {
  // eslint-disable-next-line no-var
  var __astonEphemeralVaultSecret: string | undefined;
}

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
  const envSecret = process.env.VIDEO_VAULT_SECRET || process.env.AUTH_SESSION_SECRET;
  if (envSecret && envSecret.trim().length >= 16) {
    return envSecret.trim();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("VIDEO_VAULT_SECRET (or AUTH_SESSION_SECRET) must be configured in production.");
  }
  if (!globalThis.__astonEphemeralVaultSecret) {
    globalThis.__astonEphemeralVaultSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.__astonEphemeralVaultSecret;
}

export function resolvePrivateVideoPath(fileName: string): { safe: true; fullPath: string } | { safe: false; reason: string } {
  return resolveSafePath(PRIVATE_VIDEOS_DIR, [fileName]);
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

  // Block external cross-site requests (e.g. external grabbers / SaveFrom iframe/fetch / direct tab open)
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
  sid: string;
  exp: number;
  ua: string;
  ch: string;
  kh: string;
  c: "aes-256-gcm" | "sha256-ctr";
  fn?: string;
  sb?: "supabase" | "local";
}

export function getVideoCookieName(shareId: string): string {
  const safe = shareId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `aston_vp_${safe}`;
}

export function createPlaybackSession(
  shareId: string,
  userAgent: string | null,
  cipher: "aes-256-gcm" | "sha256-ctr",
  fileName?: string,
  storageBackend?: "supabase" | "local"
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
    c: cipher,
    ...(fileName ? { fn: fileName } : {}),
    ...(storageBackend ? { sb: storageBackend } : {})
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
  fileName?: string;
  storageBackend?: "supabase" | "local";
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
    cipher: payload.c,
    fileName: payload.fn,
    storageBackend: payload.sb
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
