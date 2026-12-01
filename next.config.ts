import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import crypto from "crypto";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()"
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload"
  },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: https:",
      "connect-src 'self' https:",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'self'"
    ].join("; ")
  }
];

export default function createNextConfig(phase: string): NextConfig {
  // In local `next dev` only, generate an ephemeral per-boot random secret if .env.local
  // omits AUTH_SESSION_SECRET / VIDEO_VAULT_SECRET so Edge Middleware & Node APIs share one key.
  // Never applied during production builds or production servers.
  const devEnv: Record<string, string> = {};
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    if (!process.env.AUTH_SESSION_SECRET || process.env.AUTH_SESSION_SECRET.trim().length < 16) {
      process.env.AUTH_SESSION_SECRET = crypto.randomBytes(32).toString("hex");
    }
    if (!process.env.VIDEO_VAULT_SECRET || process.env.VIDEO_VAULT_SECRET.trim().length < 16) {
      process.env.VIDEO_VAULT_SECRET = process.env.AUTH_SESSION_SECRET;
    }
    devEnv.AUTH_SESSION_SECRET = process.env.AUTH_SESSION_SECRET;
    devEnv.VIDEO_VAULT_SECRET = process.env.VIDEO_VAULT_SECRET;
  }

  return {
    poweredByHeader: false,
    ...(Object.keys(devEnv).length > 0 ? { env: devEnv } : {}),
    images: {
      remotePatterns: [
        {
          protocol: "https",
          hostname: "astonholidays.com"
        },
        {
          protocol: "https",
          hostname: "images.unsplash.com"
        },
        {
          protocol: "https",
          hostname: "*.supabase.co"
        }
      ]
    },
    async headers() {
      return [
        {
          source: "/:path*",
          headers: securityHeaders
        }
      ];
    }
  };
}
