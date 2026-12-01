import { NextRequest, NextResponse } from "next/server";
import { Store } from "@/lib/store";
import { getSessionFromRequest, verifyCrossSiteRequest } from "@/lib/auth";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  signSessionToken
} from "@/lib/sessionToken";
import { checkRateLimitDistributed, getClientIp } from "@/lib/security";
import { loginSchema, parseWithSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
  }
  return NextResponse.json({
    authenticated: true,
    user: {
      id: session.sub,
      name: session.name,
      email: session.email,
      role: session.role
    }
  });
}

export async function POST(req: NextRequest) {
  try {
    const csrf = verifyCrossSiteRequest(req);
    if (!csrf.ok) {
      return NextResponse.json({ error: csrf.reason }, { status: 403 });
    }

    const clientIp = getClientIp(req);
    const ipLimit = await checkRateLimitDistributed(`login:ip:${clientIp}`, 10, 15 * 60);
    if (ipLimit.limited) {
      return NextResponse.json(
        {
          error: `Too many login attempts. Try again in ${ipLimit.retryAfterSeconds} seconds.`
        },
        {
          status: 429,
          headers: { "Retry-After": String(ipLimit.retryAfterSeconds) }
        }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const validated = parseWithSchema(loginSchema, rawBody);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const { email, password } = validated.data;
    const emailKey = email.toLowerCase().trim();
    const acctLimit = await checkRateLimitDistributed(`login:acct:${emailKey}`, 6, 15 * 60);
    if (acctLimit.limited) {
      return NextResponse.json(
        {
          error: `Account login temporarily throttled. Try again in ${acctLimit.retryAfterSeconds} seconds.`
        },
        {
          status: 429,
          headers: { "Retry-After": String(acctLimit.retryAfterSeconds) }
        }
      );
    }

    const user = await Store.authenticateUser(emailKey, password);
    if (!user) {
      Store.addAuditLog({
        type: "security_alert",
        method: "POST",
        endpoint: "/api/v1/auth",
        clientIp,
        statusCode: 401,
        durationMs: 0,
        status: "blocked",
        summary: `Failed login attempt for ${emailKey}`
      });
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    if (
      process.env.NODE_ENV === "production" &&
      (!process.env.AUTH_SESSION_SECRET || process.env.AUTH_SESSION_SECRET.trim().length < 16)
    ) {
      return NextResponse.json(
        {
          error:
            "Server configuration incomplete: AUTH_SESSION_SECRET (min 16 chars) must be set in environment variables."
        },
        { status: 500 }
      );
    }

    const signedToken = await signSessionToken({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    });

    const proto = req.headers.get("x-forwarded-proto") || (req.url.startsWith("https://") ? "https" : "http");
    const isHttps = proto.includes("https");

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });

    response.cookies.set(SESSION_COOKIE_NAME, signedToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS
    });

    return response;
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Authentication error" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const csrf = verifyCrossSiteRequest(req);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.reason }, { status: 403 });
  }

  const response = NextResponse.json({ success: true });
  response.cookies.delete(SESSION_COOKIE_NAME);
  return response;
}
