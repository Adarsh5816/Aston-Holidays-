-- ================================================================
-- ASTON HOLIDAYS HARDENED DATABASE SCHEMA (SUPABASE POSTGRESQL)
-- Run in Supabase SQL Editor. All sensitive operations require
-- SUPABASE_SERVICE_ROLE_KEY on the Next.js server; anonymous
-- write access and open "Allow all" policies are removed.
-- ================================================================

-- 1. Users Table (Hashed Credentials & RBAC)
CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Resorts Table
CREATE TABLE IF NOT EXISTS public.resorts (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  destination TEXT NOT NULL,
  location_details TEXT,
  google_maps_url TEXT,
  accommodation_type TEXT NOT NULL,
  stay_preference TEXT NOT NULL,
  ambience JSONB DEFAULT '[]'::jsonb,
  category TEXT,
  bedrooms INTEGER DEFAULT 1,
  bathrooms INTEGER DEFAULT 1,
  max_adults INTEGER DEFAULT 2,
  max_children INTEGER DEFAULT 0,
  max_guests INTEGER DEFAULT 2,
  price_per_night NUMERIC NOT NULL,
  b2b_rate NUMERIC,
  featured BOOLEAN DEFAULT false,
  cover_image TEXT,
  photos JSONB DEFAULT '[]'::jsonb,
  amenities JSONB DEFAULT '[]'::jsonb,
  specialities JSONB DEFAULT '[]'::jsonb,
  nearby_attractions JSONB DEFAULT '[]'::jsonb,
  check_in_time TEXT DEFAULT '01:00 PM',
  check_out_time TEXT DEFAULT '11:00 AM',
  overview TEXT,
  inclusions JSONB DEFAULT '[]'::jsonb,
  exclusions JSONB DEFAULT '[]'::jsonb,
  types JSONB DEFAULT '[]'::jsonb,
  guest_types JSONB DEFAULT '[]'::jsonb,
  guest_type TEXT,
  room_type TEXT,
  price_range TEXT,
  ambiance JSONB DEFAULT '[]'::jsonb,
  categories JSONB DEFAULT '[]'::jsonb,
  stay_type TEXT,
  rooms_provided_type TEXT,
  budget_category TEXT,
  rates JSONB,
  rooms_available_count TEXT,
  dormitory_details TEXT,
  curated_collections JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS types JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS guest_types JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS guest_type TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS room_type TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS price_range TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS ambiance JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS categories JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS stay_type TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS rooms_provided_type TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS budget_category TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS rates JSONB;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS rooms_available_count TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS dormitory_details TEXT;
ALTER TABLE public.resorts ADD COLUMN IF NOT EXISTS curated_collections JSONB DEFAULT '[]'::jsonb;

-- 3. Leads Table (Private CRM)
CREATE TABLE IF NOT EXISTS public.leads (
  id TEXT PRIMARY KEY,
  lead_number TEXT NOT NULL,
  customer_name TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  source TEXT DEFAULT 'WhatsApp',
  destination TEXT,
  accommodation_type TEXT,
  stay_preference TEXT,
  ambience TEXT,
  check_in TEXT,
  check_out TEXT,
  rooms_count INTEGER,
  adults_count INTEGER,
  children_count INTEGER,
  guests_count INTEGER,
  budget NUMERIC,
  status TEXT DEFAULT 'New',
  requested_resort_code TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 4. Invoices & Stay Vouchers Table (Private)
CREATE TABLE IF NOT EXISTS public.invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT UNIQUE NOT NULL,
  type TEXT DEFAULT 'Tax Invoice',
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  customer_address TEXT,
  resort_code TEXT NOT NULL,
  resort_name TEXT NOT NULL,
  destination TEXT NOT NULL,
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  nights INTEGER DEFAULT 1,
  guests JSONB DEFAULT '{"adults": 2, "children": 0}'::jsonb,
  items JSONB DEFAULT '[]'::jsonb,
  subtotal NUMERIC DEFAULT 0,
  gst_rate NUMERIC DEFAULT 12,
  gst_amount NUMERIC DEFAULT 0,
  discount NUMERIC DEFAULT 0,
  total_amount NUMERIC DEFAULT 0,
  advance_paid NUMERIC DEFAULT 0,
  balance_due NUMERIC DEFAULT 0,
  status TEXT DEFAULT 'Draft',
  issue_date TEXT,
  due_date TEXT,
  bank_details JSONB,
  notes TEXT,
  whatsapp_voucher_sent BOOLEAN DEFAULT false,
  whatsapp_voucher_sent_at TIMESTAMPTZ,
  is_locked BOOLEAN DEFAULT false,
  locked_reason TEXT,
  version INTEGER DEFAULT 1,
  versions JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT false;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS locked_reason TEXT;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS versions JSONB DEFAULT '[]'::jsonb;

-- 5. Site Settings (Public Read, Server-Only Write)
CREATE TABLE IF NOT EXISTS public.site_settings (
  id TEXT PRIMARY KEY DEFAULT 'global',
  hero_title TEXT,
  hero_subtitle TEXT,
  hero_banner_image TEXT,
  announcement_text TEXT,
  heritage_story_title TEXT,
  heritage_story_text TEXT,
  heritage_image TEXT,
  company_name TEXT,
  office_address TEXT,
  phone TEXT,
  email TEXT,
  whatsapp_number TEXT,
  whatsapp_webhook_url TEXT,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 6. Integration Config (Private Secrets - Server-Only)
CREATE TABLE IF NOT EXISTS public.integration_config (
  id TEXT PRIMARY KEY DEFAULT 'global',
  whatsapp_app_base_url TEXT,
  whatsapp_webhook_path TEXT,
  outbound_api_key TEXT,
  outbound_secret TEXT,
  inbound_api_key TEXT,
  inbound_secret TEXT,
  security_mode TEXT DEFAULT 'strict',
  rate_limit_per_minute INTEGER DEFAULT 120,
  allowed_ips JSONB DEFAULT '[]'::jsonb,
  bot_welcome_header TEXT,
  bot_call_to_action TEXT,
  default_min_price NUMERIC DEFAULT 2000,
  default_max_price NUMERIC DEFAULT 50000,
  last_diagnostic_ping_at TIMESTAMPTZ,
  last_diagnostic_latency_ms INTEGER,
  last_outbound_sync_at TIMESTAMPTZ,
  last_outbound_status TEXT,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 7. Security Audit Logs (Private - Server-Only)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ DEFAULT now(),
  type TEXT NOT NULL,
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  client_ip TEXT,
  status_code INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  payload_summary TEXT
);

-- 8. Catalog Content Tables (Packages, Blogs, Reviews, Bookings)
CREATE TABLE IF NOT EXISTS public.packages (
  id TEXT PRIMARY KEY,
  category TEXT,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.blogs (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.package_bookings (
  id TEXT PRIMARY KEY,
  booking_code TEXT UNIQUE NOT NULL,
  package_title TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  start_date TEXT,
  end_date TEXT,
  net_payable NUMERIC,
  advance_paid NUMERIC,
  balance_due NUMERIC,
  payment_status TEXT,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 9. Protected Video Vault Metadata (Private - Server-Only)
CREATE TABLE IF NOT EXISTS public.protected_videos (
  id TEXT PRIMARY KEY,
  share_id TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  file_name TEXT NOT NULL,
  storage_backend TEXT DEFAULT 'local',
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  watermark_text TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  views INTEGER NOT NULL DEFAULT 0,
  blocked_attempts INTEGER NOT NULL DEFAULT 0,
  passcode_hash TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 10. Distributed Serverless Rate Limiting Table & Atomic RPC
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key TEXT,
  p_max_requests INTEGER,
  p_window_seconds INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_reset TIMESTAMPTZ := now() + make_interval(secs => p_window_seconds);
  v_count INTEGER;
  v_cur_reset TIMESTAMPTZ;
  v_retry INTEGER;
BEGIN
  INSERT INTO public.rate_limits (key, count, reset_at)
  VALUES (p_key, 1, v_reset)
  ON CONFLICT (key) DO UPDATE
  SET
    count = CASE WHEN public.rate_limits.reset_at <= v_now THEN 1 ELSE public.rate_limits.count + 1 END,
    reset_at = CASE WHEN public.rate_limits.reset_at <= v_now THEN v_reset ELSE public.rate_limits.reset_at END
  RETURNING count, reset_at INTO v_count, v_cur_reset;

  v_retry := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_cur_reset - v_now)))::INTEGER);

  RETURN jsonb_build_object(
    'count', v_count,
    'limited', v_count > p_max_requests,
    'retry_after_seconds', v_retry
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

-- ================================================================
-- STRICT ROW LEVEL SECURITY (RLS) POLICIES
-- Drop all legacy "Allow all for anon" policies and deny anonymous writes.
-- ================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.protected_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

-- Remove unsafe legacy open policies
DROP POLICY IF EXISTS "Allow all for anon resorts" ON public.resorts;
DROP POLICY IF EXISTS "Allow all for anon leads" ON public.leads;
DROP POLICY IF EXISTS "Allow all for anon invoices" ON public.invoices;
DROP POLICY IF EXISTS "Allow all for anon site_settings" ON public.site_settings;
DROP POLICY IF EXISTS "Allow all for anon integration_config" ON public.integration_config;
DROP POLICY IF EXISTS "Allow all for anon audit_logs" ON public.audit_logs;

-- Public read-only catalog policies (resorts, packages, blogs, reviews, site_settings)
-- All writes & sensitive tables are accessible ONLY via server-side service_role.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'resorts' AND policyname = 'Public read resorts') THEN
    CREATE POLICY "Public read resorts" ON public.resorts FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'packages' AND policyname = 'Public read packages') THEN
    CREATE POLICY "Public read packages" ON public.packages FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'blogs' AND policyname = 'Public read blogs') THEN
    CREATE POLICY "Public read blogs" ON public.blogs FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'reviews' AND policyname = 'Public read reviews') THEN
    CREATE POLICY "Public read reviews" ON public.reviews FOR SELECT TO anon, authenticated USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'site_settings' AND policyname = 'Public read site_settings') THEN
    CREATE POLICY "Public read site_settings" ON public.site_settings FOR SELECT TO anon, authenticated USING (true);
  END IF;
END $$;

-- ================================================================
-- SUPABASE STORAGE BUCKETS & POLICIES
-- resort-media: public read, service_role write only
-- protected-videos: completely private, service_role access only
-- ================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('resort-media', 'resort-media', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('protected-videos', 'protected-videos', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read resort-media" ON storage.objects;
CREATE POLICY "Public read resort-media"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'resort-media');
