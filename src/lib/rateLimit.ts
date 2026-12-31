export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  maxTrackedKeys?: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSeconds: number;
}

const DEFAULT_CONFIG: RateLimitConfig = {
  windowMs: 60_000,
  maxRequests: 30,
  maxTrackedKeys: 1_000,
};

/**
 * Lightweight sliding-window per-key rate limiter for stateless serverless API
 * routes. Bounds tracked keys to prevent unbounded memory growth.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxTrackedKeys: number;

  constructor(config: Partial<RateLimitConfig> = {}) {
    this.windowMs = config.windowMs ?? DEFAULT_CONFIG.windowMs;
    this.maxRequests = config.maxRequests ?? DEFAULT_CONFIG.maxRequests;
    this.maxTrackedKeys =
      config.maxTrackedKeys ?? DEFAULT_CONFIG.maxTrackedKeys ?? 1_000;
  }

  check(key: string, nowMs = Date.now()): RateLimitDecision {
    const windowStart = nowMs - this.windowMs;
    const existing = this.hits.get(key) ?? [];
    const recent = existing.filter((ts) => ts > windowStart);

    if (recent.length >= this.maxRequests) {
      const oldestInWindow = recent[0] ?? nowMs;
      const resetAtMs = oldestInWindow + this.windowMs;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((resetAtMs - nowMs) / 1_000),
      );
      this.hits.set(key, recent);
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      };
    }

    recent.push(nowMs);
    this.hits.set(key, recent);
    this.pruneIfNeeded(windowStart);

    const oldest = recent[0] ?? nowMs;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - recent.length),
      resetAtMs: oldest + this.windowMs,
      retryAfterSeconds: 0,
    };
  }

  reset(): void {
    this.hits.clear();
  }

  private pruneIfNeeded(windowStart: number): void {
    if (this.hits.size <= this.maxTrackedKeys) {
      return;
    }

    for (const [trackedKey, timestamps] of this.hits.entries()) {
      const active = timestamps.filter((ts) => ts > windowStart);
      if (active.length === 0) {
        this.hits.delete(trackedKey);
      } else {
        this.hits.set(trackedKey, active);
      }
    }

    // Hard cap oldest entries if still over limit under flood
    if (this.hits.size > this.maxTrackedKeys) {
      const excess = this.hits.size - this.maxTrackedKeys;
      let removed = 0;
      for (const trackedKey of this.hits.keys()) {
        this.hits.delete(trackedKey);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }
}

export const analyzeRateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  maxTrackedKeys: 1_000,
});

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  return "local";
}

export function buildRateLimitHeaders(
  decision: RateLimitDecision,
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(decision.limit),
    "X-RateLimit-Remaining": String(decision.remaining),
    "X-RateLimit-Reset": String(Math.ceil(decision.resetAtMs / 1_000)),
  };
  if (!decision.allowed) {
    headers["Retry-After"] = String(decision.retryAfterSeconds);
  }
  return headers;
}
