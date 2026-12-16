import 'server-only';

/**
 * Lightweight in-memory sliding-window rate limiter & runtime metrics store
 * for Toron REST API v1 and SCIM 2.0 endpoints.
 *
 * Self-contained (zero Redis requirement for single-node self-hosted installs)
 * with automatic key eviction so memory stays strictly bounded.
 */

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtUnix: number;
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

const MAX_BUCKETS = 10_000;
const buckets = new Map<string, Bucket>();

const counters = {
  apiRequestsTotal: 0,
  apiRateLimitedTotal: 0,
  scimRequestsTotal: 0,
  trustRequestsTotal: 0,
};

export function incrementMetric(name: keyof typeof counters): void {
  counters[name] += 1;
}

export function getRuntimeMetrics() {
  return { ...counters, activeRateLimitBuckets: buckets.size };
}

/**
 * Evaluates and consumes 1 token for the given bucket key.
 * Default: 120 requests per 60-second window.
 */
export function checkRateLimit(
  key: string,
  limit = 120,
  windowMs = 60_000,
  nowMs = Date.now(),
): RateLimitResult {
  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, b] of buckets) {
      if (b.resetAtMs <= nowMs) buckets.delete(k);
    }
    if (buckets.size >= MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
  }

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAtMs <= nowMs) {
    bucket = { count: 0, resetAtMs: nowMs + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const allowed = bucket.count <= limit;
  const remaining = Math.max(0, limit - bucket.count);
  const resetAtUnix = Math.ceil(bucket.resetAtMs / 1000);
  const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAtMs - nowMs) / 1000));

  if (!allowed) {
    counters.apiRateLimitedTotal += 1;
  }

  return { allowed, limit, remaining, resetAtUnix, retryAfterSeconds };
}

export function rateLimitHeaders(res: RateLimitResult): Record<string, string> {
  const h: Record<string, string> = {
    'X-RateLimit-Limit': String(res.limit),
    'X-RateLimit-Remaining': String(res.remaining),
    'X-RateLimit-Reset': String(res.resetAtUnix),
  };
  if (!res.allowed) {
    h['Retry-After'] = String(res.retryAfterSeconds);
  }
  return h;
}

export function extractClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

export function resetRateLimiterForTests(): void {
  buckets.clear();
}
