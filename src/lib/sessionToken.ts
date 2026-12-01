// Edge- & Node-compatible signed session tokens using WebCrypto HMAC-SHA256.
// Never falls back to a hardcoded string in production.

export const SESSION_COOKIE_NAME = "aston_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionPayload {
  sub: string;
  name: string;
  email: string;
  role: "admin" | "staff";
  iat: number;
  exp: number;
}

declare global {
  // Ephemeral dev-only secret generated once per server boot if AUTH_SESSION_SECRET is missing locally
  // eslint-disable-next-line no-var
  var __astonEphemeralSessionSecret: string | undefined;
}

function getSessionSecret(): string {
  const envSecret = process.env.AUTH_SESSION_SECRET;
  if (envSecret && envSecret.trim().length >= 16) {
    return envSecret.trim();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SESSION_SECRET environment variable must be configured in production.");
  }
  if (!globalThis.__astonEphemeralSessionSecret) {
    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    globalThis.__astonEphemeralSessionSecret = Array.from(rand)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return globalThis.__astonEphemeralSessionSecret;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64url: string): Uint8Array {
  const pad = b64url.length % 4 === 0 ? "" : "=".repeat(4 - (b64url.length % 4));
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(getSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionToken(
  user: { id: string; name: string; email: string; role: "admin" | "staff" },
  ttlSeconds: number = SESSION_MAX_AGE_SECONDS
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    iat: now,
    exp: now + ttlSeconds
  };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey();
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(token: string | null | undefined): Promise<SessionPayload | null> {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importHmacKey();
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return null;

    const payloadJson = new TextDecoder().decode(fromBase64Url(payloadB64));
    const parsed = JSON.parse(payloadJson) as SessionPayload;

    if (!parsed || !parsed.sub || !parsed.email || (parsed.role !== "admin" && parsed.role !== "staff")) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.exp || now > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
