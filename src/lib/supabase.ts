import { createClient, SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  "";

const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  "";

const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// Public / anon-scoped client (respects strict RLS policies)
export const supabase: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      })
    : null;

// Server-only privileged client using service_role key (never exposed to browser)
export const supabaseAdmin: SupabaseClient | null =
  typeof window === "undefined" && SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      })
    : null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && (SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY));
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(supabaseAdmin);
}

/**
 * Returns the strongest available server client.
 * In production, privileged operations require SUPABASE_SERVICE_ROLE_KEY.
 */
export function getServerSupabase(): SupabaseClient | null {
  if (supabaseAdmin) return supabaseAdmin;
  if (process.env.NODE_ENV !== "production" && supabase) {
    return supabase;
  }
  return null;
}
