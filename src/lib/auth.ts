import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SessionPayload,
  verifySessionToken
} from "./sessionToken";

export type UserRole = "admin" | "staff";

/**
 * Salted scrypt password hashing (N=16384, r=8, p=1, keylen=64).
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string | undefined | null): boolean {
  if (!password || !storedHash || typeof storedHash !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;

  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  try {
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const derivedBuf = crypto.scryptSync(password, salt, expectedBuf.length, {
      N: 16384,
      r: 8,
      p: 1
    });
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Cross-Site Request Forgery (CSRF) defense for cookie-authenticated mutations.
 * Verifies Sec-Fetch-Site and exact Origin/Referer host match.
 */
export function verifyCrossSiteRequest(req: NextRequest): { ok: true } | { ok: false; reason: string } {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { ok: true };
  }

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin") {
    return { ok: false, reason: `Cross-site request blocked (sec-fetch-site=${secFetchSite})` };
  }

  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");

  if (host) {
    if (origin) {
      try {
        if (new URL(origin).host.toLowerCase() !== host) {
          return { ok: false, reason: "Cross-origin request rejected" };
        }
      } catch {
        return { ok: false, reason: "Malformed Origin header" };
      }
    }
    if (referer) {
      try {
        if (new URL(referer).host.toLowerCase() !== host) {
          return { ok: false, reason: "Cross-site Referer rejected" };
        }
      } catch {
        return { ok: false, reason: "Malformed Referer header" };
      }
    }
  }

  return { ok: true };
}

export async function getSessionFromRequest(req: NextRequest): Promise<SessionPayload | null> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function requireAuth(
  req: NextRequest,
  allowedRoles: UserRole[] = ["admin", "staff"]
): Promise<
  | { ok: true; session: SessionPayload }
  | { ok: false; response: NextResponse }
> {
  const csrf = verifyCrossSiteRequest(req);
  if (!csrf.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: csrf.reason }, { status: 403 })
    };
  }

  const session = await getSessionFromRequest(req);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required. Please sign in." },
        { status: 401 }
      )
    };
  }

  if (!allowedRoles.includes(session.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: insufficient role permissions." },
        { status: 403 }
      )
    };
  }

  return { ok: true, session };
}
