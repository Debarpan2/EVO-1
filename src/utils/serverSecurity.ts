/**
 * Pure server-side security helpers:
 * - Bounded sliding-window per-IP rate limiter with automatic stale-entry pruning
 *   (prevents unbounded Map memory growth under rotating client IPs).
 * - Strict external HTTP(S) URL validator for grounded third-party links.
 */

export interface SlidingWindowRateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxTrackedClients?: number;
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxTrackedClients: number;
  private readonly buckets = new Map<string, number[]>();
  private lastPrunedAt = 0;

  constructor(options: SlidingWindowRateLimiterOptions) {
    this.windowMs = Math.max(1_000, options.windowMs);
    this.maxRequests = Math.max(1, options.maxRequests);
    this.maxTrackedClients = Math.max(64, options.maxTrackedClients ?? 4096);
  }

  public check(clientKey: string, now = Date.now()): boolean {
    if (
      this.buckets.size >= this.maxTrackedClients ||
      now - this.lastPrunedAt >= this.windowMs
    ) {
      this.prune(now);
    }

    const existing = this.buckets.get(clientKey);
    const active = existing
      ? existing.filter((ts) => now - ts < this.windowMs)
      : [];

    if (active.length >= this.maxRequests) {
      this.buckets.set(clientKey, active);
      return false;
    }

    active.push(now);
    // Refresh insertion order so active clients are retained if eviction occurs
    this.buckets.delete(clientKey);
    this.buckets.set(clientKey, active);

    // Hard cap safety net if burst exceeds maxTrackedClients within a single window
    if (this.buckets.size > this.maxTrackedClients) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }

    return true;
  }

  public prune(now = Date.now()): number {
    this.lastPrunedAt = now;
    let removed = 0;
    for (const [key, timestamps] of this.buckets.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < this.windowMs);
      if (fresh.length === 0) {
        this.buckets.delete(key);
        removed += 1;
      } else if (fresh.length !== timestamps.length) {
        this.buckets.set(key, fresh);
      }
    }
    return removed;
  }

  public get trackedClientCount(): number {
    return this.buckets.size;
  }
}

/**
 * Validates that a grounded external URL uses only http: or https: schemes,
 * rejecting javascript:, data:, file:, or malformed URLs.
 */
export function isSafeHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export interface SupabaseAdminVerificationResult {
  ok: boolean;
  status: number;
  error?: string;
}

/**
 * Verifies an incoming `Authorization: Bearer <supabase_jwt>` header on the server
 * by invoking Supabase's existing `public.is_evo_admin()` RPC under the caller's token.
 * Never bypasses auth when Supabase is unconfigured and never requires a service_role key.
 */
export async function verifySupabaseAdminToken(options: {
  authorizationHeader: string | undefined;
  supabaseUrl: string;
  supabasePublishableKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<SupabaseAdminVerificationResult> {
  const {
    authorizationHeader,
    supabaseUrl,
    supabasePublishableKey,
    fetchImpl = fetch,
    timeoutMs = 5_000,
  } = options;

  const cleanUrl = supabaseUrl.trim().replace(/\/+$/, "");
  const cleanKey = supabasePublishableKey.trim();

  if (!cleanUrl || !cleanKey || !isSafeHttpUrl(cleanUrl)) {
    return {
      ok: false,
      status: 503,
      error: "Administrator verification requires Supabase configuration on the server.",
    };
  }

  const rawAuth = typeof authorizationHeader === "string" ? authorizationHeader.trim() : "";
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{16,8192})$/i.exec(rawAuth);
  if (!match) {
    return {
      ok: false,
      status: 401,
      error: "Missing or malformed Authorization Bearer token.",
    };
  }

  const token = match[1];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));

  try {
    const response = await fetchImpl(`${cleanUrl}/rest/v1/rpc/is_evo_admin`, {
      method: "POST",
      headers: {
        apikey: cleanKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: controller.signal,
    });

    if (response.status === 401) {
      return {
        ok: false,
        status: 401,
        error: "Authentication token is invalid or expired.",
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: 403,
        error: "Administrator verification failed.",
      };
    }

    const data: unknown = await response.json();
    if (data === true) {
      return { ok: true, status: 200 };
    }

    return {
      ok: false,
      status: 403,
      error: "Administrator privileges required.",
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: "Unable to verify administrator privileges right now.",
    };
  } finally {
    clearTimeout(timer);
  }
}

