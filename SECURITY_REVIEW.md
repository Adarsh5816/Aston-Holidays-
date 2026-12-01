# Aston Holidays — Security Remediation & Re-Audit Review

**Audit Scope:** Full-stack Next.js 15 App Router application, API routes (`/api/v1/*`), Edge middleware, Supabase schema/RLS policies, file storage, protected video vault, and repository hygiene.  
**Build & Typecheck Status:** `npx tsc --noEmit` and `npm run build` (`Next.js 15.5.29`) passed after final edits.  
**Live Verification:** All 11 automated HTTP security checks passed against the compiled production server (`next start`).  
**Static Secret Scan:** `0` matches across `src/`, `scripts/`, `supabase_schema.sql`, `data_store.json`, `data_store.backup.json`, `next.config.ts`, and `.env.example`.

---

## 1. Secrets & Credentials (Critical)

| Finding | Remediation Implemented | Primary Files |
| :--- | :--- | :--- |
| Hardcoded plaintext default users (`admin`, `staff`) and backdoor password bypass (`admin123`, `ams.5816` for specific email) | Removed `defaultUsers` plaintext credentials and backdoor email logic. Replaced with salted `scrypt` (`N=16384, r=8, p=1`) password hashing (`hashPassword`, `verifyPassword`) verified via `crypto.timingSafeEqual` against `public.users`. | [src/lib/auth.ts](src/lib/auth.ts), [src/lib/store.ts](src/lib/store.ts), [src/lib/types.ts](src/lib/types.ts) |
| Client login page one-click hardcoded credential buttons | Removed demo credential auto-fill buttons and plaintext passwords from login UI. Added open-redirect protection on `?next=` redirects. | [src/app/login/page.tsx](src/app/login/page.tsx) |
| Hardcoded Super-Admin passkeys (`aston@admin2026`, `admin`, `admin123`, `ams.5816`) on both client and server | Removed all hardcoded passkeys and UI hints. Code Studio unlock now verifies via `POST /api/v1/dev/code-studio` using `SUPER_ADMIN_PASSKEY` (when configured) or re-authenticates the signed-in admin's hashed password, gated by `admin` role. | [src/app/api/v1/dev/code-studio/route.ts](src/app/api/v1/dev/code-studio/route.ts), [src/app/admin/dev/page.tsx](src/app/admin/dev/page.tsx) |
| Committed Supabase URL, anon JWT, and default integration secrets across source, scripts, and data store | Removed committed Supabase URLs/JWTs and hardcoded `aston_sec_live_*` / `aston_webhook_secret_*` strings from runtime code, helper scripts, `supabase_schema.sql`, and help text. Scrubbed `users` (`[]`) and integration keys from `data_store.json` and `data_store.backup.json`. Added `.env.example` and `scripts/create-user.ts`. | [src/lib/supabase.ts](src/lib/supabase.ts), [src/lib/store.ts](src/lib/store.ts), [scripts/seed-supabase.ts](scripts/seed-supabase.ts), [scripts/import-sheet.ts](scripts/import-sheet.ts), [scripts/test-supabase.ts](scripts/test-supabase.ts), [scripts/create-user.ts](scripts/create-user.ts), [.env.example](.env.example), [data_store.json](data_store.json) |
| Hardcoded HMAC fallback secret in Video Vault | Removed static fallback string; requires `VIDEO_VAULT_SECRET` / `AUTH_SESSION_SECRET` in production and uses an ephemeral per-process random secret in local development only. | [src/lib/videoSecurity.ts](src/lib/videoSecurity.ts) |

---

## 2. Authentication & Authorization (Critical)

| Finding | Remediation Implemented | Primary Files |
| :--- | :--- | :--- |
| Unsigned client-readable `aston_session` JSON cookie | Replaced with HMAC-SHA256 signed stateless session tokens (`signSessionToken`, `verifySessionToken`) using WebCrypto (`crypto.subtle`) and `HttpOnly`, `SameSite=Lax`, `Secure` (HTTPS) flags. | [src/lib/sessionToken.ts](src/lib/sessionToken.ts), [src/app/api/v1/auth/route.ts](src/app/api/v1/auth/route.ts) |
| Missing middleware protection for `/admin` and private `/api/v1/*` routes | Added Next.js Edge middleware enforcing signed sessions on `/admin/:path*` and all private `/api/v1/:path*` routes, with explicit allowlists for public catalog `GET` routes, public lead/itinerary inquiry `POST` routes, `/api/v1/recommend`, `/api/v1/resort-sync/webhook`, and public `/watch/[id]` video streaming endpoints. | [src/middleware.ts](src/middleware.ts) |
| Missing RBAC separation between `admin` and `staff` | Enforced `admin` vs `staff` roles in both middleware and route-level `requireAuth(req, roles)` checks. `staff` is denied access to `/admin/dev`, `/admin/customizer`, `/api/v1/dev/*`, `POST /api/v1/settings`, `POST /api/v1/fonts`, PMS connection management, and all `DELETE` endpoints (`403 Forbidden`). `AdminSidebar` queries `GET /api/v1/auth` instead of reading `document.cookie`. | [src/middleware.ts](src/middleware.ts), [src/lib/auth.ts](src/lib/auth.ts), [src/components/AdminSidebar.tsx](src/components/AdminSidebar.tsx) |
| Brute-force login exposure & CSRF risk | Added IP (`10 req / 15m`) + account (`6 req / 15m`) distributed rate limiting on `POST /api/v1/auth`, plus `verifyCrossSiteRequest` (`Sec-Fetch-Site` + exact `Origin`/`Referer` host match) in both middleware and `requireAuth`. | [src/app/api/v1/auth/route.ts](src/app/api/v1/auth/route.ts), [src/lib/auth.ts](src/lib/auth.ts) |

---

## 3. Database Row-Level Security & Data Layer (Critical)

| Finding | Remediation Implemented | Primary Files |
| :--- | :--- | :--- |
| Open `"Allow all for anon ... USING (true) WITH CHECK (true)"` Supabase RLS policies | Removed all open anonymous write/read policies and added `DROP POLICY IF EXISTS` migration guards. Enabled RLS across all 13 tables (`users`, `resorts`, `leads`, `invoices`, `site_settings`, `integration_config`, `audit_logs`, `packages`, `blogs`, `reviews`, `package_bookings`, `protected_videos`, `rate_limits`). Only public catalog tables allow `SELECT` for `anon`; private tables grant zero `anon` access and operate exclusively server-side via `SUPABASE_SERVICE_ROLE_KEY`. | [supabase_schema.sql](supabase_schema.sql), [src/lib/supabase.ts](src/lib/supabase.ts) |
| JSON flat-file reliance & missing storage abstraction | Configured `supabaseAdmin` (`SUPABASE_SERVICE_ROLE_KEY`) as primary server store across live readers/writers, guarded serverless `VERCEL` read-only filesystems in `saveData`, and introduced `storage.ts` supporting `resort-media` and private `protected-videos` Supabase Storage buckets with safe local dev fallback. | [src/lib/store.ts](src/lib/store.ts), [src/lib/storage.ts](src/lib/storage.ts) |

---

## 4. API Hardening (High)

| Finding | Remediation Implemented | Primary Files |
| :--- | :--- | :--- |
| Unauthenticated PMS inbound webhook (`/api/v1/resort-sync/webhook`) | Added `verifyWebhookSignature` requiring HMAC-SHA256 (`x-webhook-signature` / `x-aston-signature`) and `x-webhook-timestamp` replay protection (`<= 5 min` skew), plus distributed rate limiting and payload bounds. | [src/app/api/v1/resort-sync/webhook/route.ts](src/app/api/v1/resort-sync/webhook/route.ts), [src/lib/security.ts](src/lib/security.ts) |
| SSRF vulnerabilities in outbound pings & webhooks | Implemented `validateOutboundUrl` with DNS resolution blocking loopback (`127.0.0.0/8`, `::1`), cloud metadata (`169.254.0.0/16`), RFC1918 private subnets, CGNAT, and non-HTTPS URLs (unless `ALLOW_LOCAL_WEBHOOKS=true` in non-prod dev), paired with `redirect: "error"`. Applied to `/api/v1/dev`, `/api/v1/invoices/confirm`, `/api/v1/resort-sync`, and `/api/v1/settings`. | [src/lib/security.ts](src/lib/security.ts), [src/app/api/v1/dev/route.ts](src/app/api/v1/dev/route.ts), [src/app/api/v1/invoices/confirm/route.ts](src/app/api/v1/invoices/confirm/route.ts), [src/app/api/v1/resort-sync/route.ts](src/app/api/v1/resort-sync/route.ts) |
| Weak upload validation & inline `.svg` XSS vector | Added magic-byte binary inspection (`detectImageMimeFromMagicBytes`, `detectVideoMagicBytes`), blocked `.svg` uploads and inline `.svg` serving, and enforced size/count caps (`10 MB`/image, `5 MB`/chunk, `250 MB`/video). | [src/lib/security.ts](src/lib/security.ts), [src/app/api/v1/upload/route.ts](src/app/api/v1/upload/route.ts), [src/app/api/v1/videos/upload/route.ts](src/app/api/v1/videos/upload/route.ts) |
| Partial path traversal sanitization in `/uploads/[...path]` | Replaced string `.replace("..", "")` with `resolveSafePath` enforcing segment checks, null-byte rejection, `path.resolve` prefix containment, and `fs.realpathSync` symlink escape protection. Applied across `/uploads/[...path]` and `private_videos` operations. | [src/app/uploads/[...path]/route.ts](src/app/uploads/%5B...path%5D/route.ts), [src/lib/security.ts](src/lib/security.ts), [src/lib/videoSecurity.ts](src/lib/videoSecurity.ts) |
| Unauthenticated AI brochure endpoint & query-param API key exposure | Protected `/api/v1/brochures/ai-enhance` with `requireAuth`, distributed rate limiting (`20 req/min`), Zod schema validation, Gemini model allowlisting, `x-goog-api-key` header (instead of URL query param), and output sanitization. | [src/app/api/v1/brochures/ai-enhance/route.ts](src/app/api/v1/brochures/ai-enhance/route.ts) |
| In-memory rate limiter unsuitable for Vercel serverless | Added `checkRateLimitDistributed` supporting Upstash Redis REST (`INCR` + `EXPIRE`), Supabase Postgres `public.check_rate_limit` atomic RPC (`rate_limits` table), and local in-memory fallback. | [src/lib/rateLimit.ts](src/lib/rateLimit.ts), [supabase_schema.sql](supabase_schema.sql) |

---

## 5. Validation, Headers, Video Protection, Cleanup, CI & Dependencies (Medium)

- **Input Validation & XSS/CSS Injection Hardening:** Added centralized Zod validation schemas with prototype-pollution key stripping (`__proto__`, `constructor`, `prototype`) in [src/lib/validation.ts](src/lib/validation.ts) across API routes; restricted `TypographyProvider` font names via regex and switched to `textContent`; escaped HTML attributes/titles in [src/lib/printUtils.ts](src/lib/printUtils.ts).
- **Security Headers:** Configured `poweredByHeader: false`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `Content-Security-Policy` in [next.config.ts](next.config.ts).
- **Protected Video Vault Hardening:** Added `requireAuth` on vault list/upload/edit/delete endpoints, salted `scrypt` hashing for viewer passcodes (`passcodeHash`), distributed rate limiting on `/session`, `Cross-Origin-Resource-Policy: same-origin` on chunk streams, and private Supabase Storage support (`protected-videos` bucket).
- **Repository Cleanup & CI:** Removed unused scraped artifacts (`scrape.js`, `scraped_data/`, `wp-json-root.json`, `install.bat`). Added GitHub Actions workflow ([.github/workflows/ci.yml](.github/workflows/ci.yml)) running secret pattern checks, `tsc --noEmit`, `npm run build`, and `npm audit --audit-level=critical`.
- **Dependencies:** Installed `zod` (`^4.6.7`), upgraded `jspdf` (`^4.2.1`) resolving the critical `jspdf`/`dompurify` XSS advisories, upgraded `next` to `15.5.29`, and ran `npm audit fix` (reducing advisories from 5 total including 1 critical down to 0 critical).

---

## 6. Verification & Deployment Checklist

### Automated Verification Observed
1. **Static Secret & Hygiene Scan:** `0` secret/backdoor matches in tracked source files, scripts, and SQL; `data_store.json` `users` array length is `0` and stored integration keys are empty.
2. **Typecheck & Production Build:** `npx tsc --noEmit` passed with 0 errors; `npm run build` (`Next.js 15.5.29`) compiled cleanly including `Middleware` (`35.1 kB`) and all 28 static/dynamic route entries.
3. **Live HTTP Security Probe (`next start -p 3098`):**
   - Security headers verified (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Content-Security-Policy`, `X-Powered-By` stripped).
   - Unauthenticated `/admin` -> `307` redirect to `/login`; `/api/v1/dev`, `/api/v1/invoices`, `/api/v1/leads`, `/api/v1/videos`, and `/api/v1/brochures/ai-enhance` -> `401`.
   - Unsigned forged `aston_session` cookie -> `401`.
   - RBAC: `staff` signed session -> `403` on `/api/v1/dev`, `307` on `/admin/dev`, `200` on `/api/v1/leads`; `admin` signed session -> `200` on `/api/v1/dev` with masked secrets.
   - Cross-origin mutating request -> `403`.
   - SSRF probe (`http://169.254.169.254/latest/meta-data/`) -> `400` blocked.
   - Path traversal (`/uploads/..%2F..%2Fpackage.json`) -> `403`.
   - Unsigned PMS webhook -> `401`; valid HMAC-SHA256 + timestamp webhook -> `200`.
   - Fake `.jpg` shell script upload -> `400` blocked by magic-byte check.
   - Login brute-force probe -> `429 Too Many Requests`.
4. **Dependency Audit:** `npm audit --audit-level=critical` exited `0` (0 critical advisories). Remaining 2 advisories (1 moderate, 1 high on `postcss <= 8.5.22` bundled under `next`) require a breaking major upgrade to `next@16.4.6` if scheduled separately.

### Required Operator Actions Before Production Go-Live
1. **Apply Hardened Database Schema:** Run [supabase_schema.sql](supabase_schema.sql) in the Supabase SQL Editor to drop legacy open `anon` policies, create `users`, `protected_videos`, `rate_limits`, and `check_rate_limit`, and provision the `resort-media` and `protected-videos` storage buckets.
2. **Rotate & Set Environment Variables:** Rotate previously committed Supabase/API/webhook secrets and configure `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SESSION_SECRET`, `VIDEO_VAULT_SECRET`, `RESORT_WEBHOOK_SECRET`, `WHATSAPP_INBOUND_API_KEY`, `WHATSAPP_INBOUND_SECRET`, `WHATSAPP_OUTBOUND_API_KEY`, `WHATSAPP_OUTBOUND_SECRET`, `SUPER_ADMIN_PASSKEY`, and `GEMINI_API_KEY` in `.env.local` and Vercel Project Settings (plus `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` if Redis rate limiting is preferred over Supabase `rate_limits`).
3. **Provision Initial Admin/Staff Accounts:** Run `npx tsx scripts/create-user.ts <email> <strong-password> admin "<Name>"` to insert salted `scrypt` users into `public.users`.
