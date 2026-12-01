import { getServerSupabase } from "./supabase";

export interface RateLimitResult {
  limited: boolean;
  currentCount: number;
  retryAfterSeconds: number;
  backend: "upstash" | "supabase" | "memory";
}

interface MemoryRecord {
  timestamps: number[];
}

const memoryStore = new Map<string, MemoryRecord>();

if (typeof setInterval !== "undefined") {
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of memoryStore.entries()) {
      record.timestamps = record.timestamps.filter((ts) => now - ts < 15 * 60 * 1000);
      if (record.timestamps.length === 0) {
        memoryStore.delete(key);
      }
    }
  }, 60 * 1000);
  if (typeof cleanupTimer === "object" && "unref" in cleanupTimer) {
    cleanupTimer.unref();
  }
}

export function checkMemoryRateLimit(
  identifier: string,
  maxRequests: number = 120,
  windowSeconds: number = 60
): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  let record = memoryStore.get(identifier);
  if (!record) {
    record = { timestamps: [] };
    memoryStore.set(identifier, record);
  }

  record.timestamps = record.timestamps.filter((ts) => now - ts < windowMs);

  if (record.timestamps.length >= maxRequests) {
    const oldest = record.timestamps[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return {
      limited: true,
      currentCount: record.timestamps.length,
      retryAfterSeconds,
      backend: "memory"
    };
  }

  record.timestamps.push(now);
  return {
    limited: false,
    currentCount: record.timestamps.length,
    retryAfterSeconds: 0,
    backend: "memory"
  };
}

/**
 * Distributed rate limiter for Vercel serverless functions.
 * Priority:
 *  1. Upstash Redis REST API (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
 *  2. Supabase PostgreSQL atomic check_rate_limit RPC (rate_limits table)
 *  3. Local sliding-window in-memory fallback
 */
export async function checkRateLimitDistributed(
  identifier: string,
  maxRequests: number = 120,
  windowSeconds: number = 60
): Promise<RateLimitResult> {
  const safeKey = `rl:${identifier.slice(0, 180)}`;

  // 1. Upstash Redis REST API
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (upstashUrl && upstashToken) {
    try {
      const pipelineRes = await fetch(`${upstashUrl.replace(/\/+$/, "")}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${upstashToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify([
          ["INCR", safeKey],
          ["EXPIRE", safeKey, String(windowSeconds), "NX"],
          ["TTL", safeKey]
        ]),
        signal: AbortSignal.timeout(2500)
      });

      if (pipelineRes.ok) {
        const results = await pipelineRes.json();
        const count = Number(results?.[0]?.result || 1);
        const ttl = Math.max(1, Number(results?.[2]?.result || windowSeconds));
        return {
          limited: count > maxRequests,
          currentCount: count,
          retryAfterSeconds: count > maxRequests ? ttl : 0,
          backend: "upstash"
        };
      }
    } catch {
      // Fall through to Supabase / memory
    }
  }

  // 2. Supabase Postgres distributed counter RPC
  const sb = getServerSupabase();
  if (sb) {
    try {
      const { data, error } = await sb.rpc("check_rate_limit", {
        p_key: safeKey,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds
      });

      if (!error && data && typeof data.count === "number") {
        return {
          limited: Boolean(data.limited),
          currentCount: Number(data.count),
          retryAfterSeconds: Number(data.retry_after_seconds || windowSeconds),
          backend: "supabase"
        };
      }
    } catch {
      // Fall back if rate_limits RPC isn't deployed yet
    }
  }

  // 3. In-memory fallback
  return checkMemoryRateLimit(safeKey, maxRequests, windowSeconds);
}
