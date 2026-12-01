import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./lib/sessionToken";

const ADMIN_ONLY_PAGE_PREFIXES = ["/admin/dev", "/admin/customizer"];

function isPublicReadCatalogRoute(pathname: string, method: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  return (
    pathname === "/api/v1/resorts" ||
    pathname === "/api/v1/packages" ||
    pathname === "/api/v1/blogs" ||
    pathname === "/api/v1/reviews" ||
    pathname === "/api/v1/taxonomies" ||
    pathname === "/api/v1/fonts" ||
    pathname === "/api/v1/settings" ||
    /^\/api\/v1\/brochures\/[^/]+\/pdf$/.test(pathname)
  );
}

function isPublicInquirySubmission(pathname: string, method: string): boolean {
  if (method !== "POST") return false;
  return pathname === "/api/v1/leads" || pathname === "/api/v1/itineraries";
}

function isPublicProtectedVideoViewerEndpoint(pathname: string, method: string): boolean {
  // Video vault list (/api/v1/videos) and upload (/api/v1/videos/upload) remain strictly private.
  if (pathname === "/api/v1/videos" || pathname === "/api/v1/videos/upload") {
    return false;
  }
  if (method === "GET" && /^\/api\/v1\/videos\/[^/]+$/.test(pathname)) return true;
  if (method === "POST" && /^\/api\/v1\/videos\/[^/]+\/session$/.test(pathname)) return true;
  if (method === "GET" && /^\/api\/v1\/videos\/[^/]+\/chunk$/.test(pathname)) return true;
  return false;
}

function isMachineAuthRoute(pathname: string): boolean {
  return pathname === "/api/v1/recommend" || pathname === "/api/v1/resort-sync/webhook";
}

function isAdminOnlyApi(pathname: string, method: string): boolean {
  if (pathname.startsWith("/api/v1/dev")) return true;
  if (pathname === "/api/v1/settings" && method !== "GET") return true;
  if (pathname === "/api/v1/fonts" && method !== "GET") return true;
  if (method === "DELETE" && pathname.startsWith("/api/v1/")) return true;
  return false;
}

function checkEdgeCsrf(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin") return false;

  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  if (host) {
    if (origin) {
      try {
        if (new URL(origin).host.toLowerCase() !== host) return false;
      } catch {
        return false;
      }
    }
    if (referer) {
      try {
        if (new URL(referer).host.toLowerCase() !== host) return false;
      } catch {
        return false;
      }
    }
  }
  return true;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();

  // 1. Protect all /admin/* UI routes
  if (pathname.startsWith("/admin")) {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (!session) {
      const loginUrl = req.nextUrl.clone();
      loginUrl.pathname = "/login";
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }

    if (
      session.role !== "admin" &&
      ADMIN_ONLY_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
    ) {
      const adminUrl = req.nextUrl.clone();
      adminUrl.pathname = "/admin";
      adminUrl.searchParams.set("forbidden", "1");
      return NextResponse.redirect(adminUrl);
    }

    return NextResponse.next();
  }

  // 2. Protect private /api/v1/* endpoints
  if (pathname.startsWith("/api/v1/")) {
    if (pathname === "/api/v1/auth") {
      if (method === "POST" || method === "DELETE") {
        if (!checkEdgeCsrf(req)) {
          return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
        }
      }
      return NextResponse.next();
    }

    if (
      isPublicReadCatalogRoute(pathname, method) ||
      isPublicInquirySubmission(pathname, method) ||
      isPublicProtectedVideoViewerEndpoint(pathname, method) ||
      isMachineAuthRoute(pathname)
    ) {
      return NextResponse.next();
    }

    if (!checkEdgeCsrf(req)) {
      return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
    }

    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in." },
        { status: 401 }
      );
    }

    if (isAdminOnlyApi(pathname, method) && session.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: administrator role required." },
        { status: 403 }
      );
    }

    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/api/v1/:path*"]
};
