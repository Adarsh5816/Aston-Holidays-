import crypto from "crypto";
import dns from "dns/promises";
import fs from "fs";
import net from "net";
import path from "path";
import { NextRequest } from "next/server";
import { checkMemoryRateLimit, checkRateLimitDistributed } from "./rateLimit";

// ==========================================
// 1. TIMING-SAFE COMPARISON (Anti-Timing Attack)
// ==========================================
export function timingSafeCompare(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  try {
    const bufA = Buffer.from(provided, "utf8");
    const bufB = Buffer.from(expected, "utf8");
    if (bufA.length !== bufB.length) {
      crypto.timingSafeEqual(bufA, bufA);
      return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

// ==========================================
// 2. RATE LIMITERS (Distributed Vercel + Memory Fallback)
// ==========================================
export function checkRateLimit(
  identifier: string,
  maxPerMinute: number = 120
): { limited: boolean; currentCount: number; retryAfterSeconds: number } {
  const res = checkMemoryRateLimit(identifier, maxPerMinute, 60);
  return {
    limited: res.limited,
    currentCount: res.currentCount,
    retryAfterSeconds: res.retryAfterSeconds
  };
}

export { checkRateLimitDistributed };

// ==========================================
// 3. CLIENT IP RESOLVER
// ==========================================
export function getClientIp(req: NextRequest): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for");
  if (vercelIp) return vercelIp.split(",")[0].trim();

  const cfConnectingIp = req.headers.get("cf-connecting-ip");
  if (cfConnectingIp) return cfConnectingIp.trim();

  const xRealIp = req.headers.get("x-real-ip");
  if (xRealIp) return xRealIp.trim();

  const xForwardedFor = req.headers.get("x-forwarded-for");
  if (xForwardedFor) return xForwardedFor.split(",")[0].trim();

  return "127.0.0.1";
}

// ==========================================
// 4. INBOUND API AUTHENTICATION VERIFIER
// ==========================================
export interface AuthVerificationResult {
  authorized: boolean;
  reason?: string;
  clientIp: string;
  isDiagnosticPing: boolean;
}

export function verifyInboundSecurity(
  req: NextRequest,
  config: {
    securityMode?: string;
    allowedIps?: string[];
    inboundApiKey?: string;
    inboundSecret?: string;
  },
  body?: any
): AuthVerificationResult {
  const clientIp = getClientIp(req);

  const userAgent = req.headers.get("user-agent") || "";
  const isDiagnosticPing =
    body?._diagnosticPing === true ||
    userAgent.includes("WhatsAppAPI-DevSync") ||
    req.nextUrl.searchParams.get("ping") === "true";

  // Check IP whitelist if configured
  if (config.allowedIps && config.allowedIps.length > 0) {
    const isWhitelisted = config.allowedIps.some(
      (allowed) => allowed === clientIp || allowed === "127.0.0.1" || allowed === "::1"
    );
    if (!isWhitelisted) {
      return {
        authorized: false,
        reason: `IP ${clientIp} is not in the allowed integration whitelist`,
        clientIp,
        isDiagnosticPing
      };
    }
  }

  // Only allow permissive mode in non-production local dev when explicitly configured
  if (config.securityMode === "permissive" && process.env.NODE_ENV !== "production") {
    return { authorized: true, clientIp, isDiagnosticPing };
  }

  // Note: Do NOT accept apiKey in URL query string to prevent leakage in server logs/Referers
  const apiKeyHeader = req.headers.get("x-api-key");
  const authHeader = req.headers.get("authorization");

  let bearerToken: string | null = null;
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    bearerToken = authHeader.substring(7).trim();
  }

  const providedKey = apiKeyHeader || bearerToken;
  if (!providedKey) {
    return {
      authorized: false,
      reason: "Missing security credentials (x-api-key header or Authorization: Bearer token required)",
      clientIp,
      isDiagnosticPing
    };
  }

  const expectedApiKey = process.env.WHATSAPP_INBOUND_API_KEY || config.inboundApiKey || "";
  const expectedSecret = process.env.WHATSAPP_INBOUND_SECRET || config.inboundSecret || "";

  if (!expectedApiKey && !expectedSecret) {
    return {
      authorized: false,
      reason: "Inbound API credentials are not configured on the server",
      clientIp,
      isDiagnosticPing
    };
  }

  const keyMatches =
    (expectedApiKey && timingSafeCompare(providedKey, expectedApiKey)) ||
    (expectedSecret && timingSafeCompare(providedKey, expectedSecret)) ||
    Boolean(bearerToken && expectedSecret && timingSafeCompare(bearerToken, expectedSecret));

  if (!keyMatches) {
    return {
      authorized: false,
      reason: "Invalid API key or authorization token provided",
      clientIp,
      isDiagnosticPing
    };
  }

  return { authorized: true, clientIp, isDiagnosticPing };
}

// ==========================================
// 5. WEBHOOK HMAC-SHA256 SIGNATURE VERIFIER
// ==========================================
export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  timestampHeader: string | null,
  secret: string
): { valid: boolean; reason?: string } {
  if (!secret || secret.trim().length < 8) {
    return { valid: false, reason: "Webhook secret is not configured on the server" };
  }

  if (!signatureHeader) {
    return { valid: false, reason: "Missing x-webhook-signature header" };
  }

  // Optional replay-attack protection when x-webhook-timestamp is provided (or required)
  if (!timestampHeader) {
    return { valid: false, reason: "Missing x-webhook-timestamp header" };
  }

  const tsNum = Number(timestampHeader);
  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
    return { valid: false, reason: "Webhook timestamp expired or invalid (> 5 minutes skew)" };
  }

  const normalizedSig = signatureHeader.replace(/^sha256=/i, "").trim().toLowerCase();
  const signedPayload = `${timestampHeader}.${rawBody}`;
  const expectedHmac = crypto.createHmac("sha256", secret).update(signedPayload).digest("hex");

  // Also allow body-only HMAC for legacy PMS providers if timestamp is valid
  const expectedLegacyHmac = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  if (
    timingSafeCompare(normalizedSig, expectedHmac) ||
    timingSafeCompare(normalizedSig, expectedLegacyHmac)
  ) {
    return { valid: true };
  }

  return { valid: false, reason: "Invalid webhook HMAC signature" };
}

// ==========================================
// 6. SSRF PROTECTION FOR OUTBOUND WEBHOOKS / REQUESTS
// ==========================================
function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 AWS/GCP/Azure IMDS link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrReservedIp(lower.replace("::ffff:", ""));
    }
    return false;
  }

  return true;
}

export async function validateOutboundUrl(
  rawUrl: string
): Promise<{ safe: true; url: URL } | { safe: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { safe: false, reason: "Invalid URL format" };
  }

  const allowLocal =
    process.env.ALLOW_LOCAL_WEBHOOKS === "true" && process.env.NODE_ENV !== "production";

  if (parsed.protocol !== "https:" && !(allowLocal && parsed.protocol === "http:")) {
    return {
      safe: false,
      reason: "Outbound URL must use HTTPS (HTTP localhost only allowed in dev with ALLOW_LOCAL_WEBHOOKS=true)"
    };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: "Embedded credentials in URL are prohibited" };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !allowLocal &&
    (hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname === "metadata.google.internal")
  ) {
    return { safe: false, reason: "Internal/localhost destinations are blocked (SSRF guard)" };
  }

  if (allowLocal && (hostname === "localhost" || hostname === "127.0.0.1")) {
    return { safe: true, url: parsed };
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { safe: false, reason: `Blocked private/reserved IP address (${hostname})` };
    }
    return { safe: true, url: parsed };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) {
      return { safe: false, reason: "Hostname failed DNS resolution" };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          safe: false,
          reason: `Hostname resolves to blocked private/internal IP (${rec.address})`
        };
      }
    }
  } catch {
    return { safe: false, reason: "Failed to resolve outbound hostname via DNS" };
  }

  return { safe: true, url: parsed };
}

// ==========================================
// 7. PATH TRAVERSAL & UPLOAD MAGIC-BYTE GUARDS
// ==========================================
export function resolveSafePath(
  baseDir: string,
  segments: string[]
): { safe: true; fullPath: string } | { safe: false; reason: string } {
  if (!segments || segments.length === 0) {
    return { safe: false, reason: "Empty path" };
  }

  for (const seg of segments) {
    if (
      !seg ||
      seg === "." ||
      seg === ".." ||
      seg.includes("..") ||
      seg.includes("/") ||
      seg.includes("\\") ||
      seg.includes("\0")
    ) {
      return { safe: false, reason: "Path traversal sequence rejected" };
    }
  }

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);

  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return { safe: false, reason: "Resolved path escapes allowed directory" };
  }

  // Symlink escape guard when target already exists
  if (fs.existsSync(resolvedTarget)) {
    try {
      const realBase = fs.existsSync(resolvedBase) ? fs.realpathSync(resolvedBase) : resolvedBase;
      const realTarget = fs.realpathSync(resolvedTarget);
      if (!realTarget.startsWith(realBase + path.sep)) {
        return { safe: false, reason: "Symlink escape blocked" };
      }
    } catch {
      return { safe: false, reason: "Unable to verify realpath" };
    }
  }

  return { safe: true, fullPath: resolvedTarget };
}

export function detectImageMimeFromMagicBytes(buf: Buffer): { valid: boolean; ext?: string; mime?: string } {
  if (buf.length < 12) return { valid: false };

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { valid: true, ext: ".jpg", mime: "image/jpeg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { valid: true, ext: ".png", mime: "image/png" };
  }
  // GIF: GIF87a / GIF89a
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return { valid: true, ext: ".gif", mime: "image/gif" };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { valid: true, ext: ".webp", mime: "image/webp" };
  }
  // ISO BMFF (AVIF / HEIC / HEIF): ....ftypavif / heic / mif1
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii");
    if (brand === "avif" || brand === "avis") return { valid: true, ext: ".avif", mime: "image/avif" };
    if (brand === "heic" || brand === "heix" || brand === "mif1") {
      return { valid: true, ext: ".heic", mime: "image/heic" };
    }
  }
  // BMP: BM
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return { valid: true, ext: ".bmp", mime: "image/bmp" };
  }

  return { valid: false };
}

export function detectVideoMagicBytes(buf: Buffer, ext: string): boolean {
  if (buf.length < 12) return false;
  if (ext === ".mp4" || ext === ".m4v" || ext === ".mov") {
    return buf.subarray(4, 8).toString("ascii") === "ftyp";
  }
  if (ext === ".webm") {
    // EBML header: 1A 45 DF A3
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (ext === ".ogg" || ext === ".ogv") {
    return buf.subarray(0, 4).toString("ascii") === "OggS";
  }
  return false;
}

// ==========================================
// 8. SANITIZATION & ANTI-INJECTION SHIELD
// ==========================================
export function sanitizeString(val: any, maxLength: number = 250): string {
  if (val === null || val === undefined) return "";
  let str = String(val).trim();
  str = str.replace(/<[^>]*>?/gm, "");
  str = str.replace(/javascript:/gi, "");
  str = str.replace(/data:/gi, "");
  if (str.includes("__proto__") || str.includes("constructor") || str.includes("prototype")) {
    str = str.replace(/__proto__|constructor|prototype/gi, "");
  }
  return str.slice(0, maxLength);
}

export function sanitizePhone(val: any): string {
  if (!val) return "";
  return String(val).replace(/[^0-9+]/g, "").slice(0, 20);
}

export function sanitizeNumber(val: any, min: number = 0, max: number = 10000000): number | undefined {
  if (val === undefined || val === null || val === "") return undefined;
  const num = Number(val);
  if (isNaN(num)) return undefined;
  return Math.max(min, Math.min(max, num));
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function stripDangerousKeys<T>(obj: T): T {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(stripDangerousKeys) as unknown as T;
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj as Record<string, any>)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    clean[k] = stripDangerousKeys(v);
  }
  return clean as T;
}
