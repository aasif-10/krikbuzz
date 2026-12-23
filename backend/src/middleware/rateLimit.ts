import type { NextFunction, Request, Response } from 'express';
import { getRedisPub } from '../config/redis';
import { logger } from '../config/logger';
import { TooManyRequestsError } from '../utils/errors';

// Atomic sliding-window rate limiter using Redis sorted sets.
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max_req = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= max_req then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry_ms = window
  if #oldest >= 2 then
    retry_ms = math.max(100, window - (now - tonumber(oldest[2])))
  end
  return {0, count, retry_ms}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, count + 1, 0}
`;

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
  backend: 'redis' | 'memory';
}

const memoryWindows = new Map<string, number[]>();

export function resetMemoryRateLimits(): void {
  memoryWindows.clear();
}

export async function checkSlidingWindowRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs = Date.now()
): Promise<RateLimitResult> {
  const redis = getRedisPub();
  if (redis) {
    try {
      const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
      const res = (await redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        `krikbuzz:rl:${key}`,
        String(nowMs),
        String(windowMs),
        String(maxRequests),
        member
      )) as [number, number, number];
      return {
        allowed: res[0] === 1,
        count: Number(res[1]),
        retryAfterSeconds: Math.max(1, Math.ceil(Number(res[2]) / 1000)),
        backend: 'redis',
      };
    } catch (err) {
      logger.warn('Redis rate limiter failed; falling back to in-memory limiter', {
        key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Single-instance fallback sliding window
  const cutoff = nowMs - windowMs;
  const existing = (memoryWindows.get(key) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? nowMs;
    const retryMs = Math.max(100, windowMs - (nowMs - oldest));
    memoryWindows.set(key, existing);
    return {
      allowed: false,
      count: existing.length,
      retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
      backend: 'memory',
    };
  }

  existing.push(nowMs);
  memoryWindows.set(key, existing);
  return {
    allowed: true,
    count: existing.length,
    retryAfterSeconds: 0,
    backend: 'memory',
  };
}

export function createRateLimitMiddleware(options: {
  prefix: string;
  maxRequests: number;
  windowMs: number;
  keyFn: (req: Request) => string;
  message?: string;
}) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = `${options.prefix}:${options.keyFn(req)}`;
      const result = await checkSlidingWindowRateLimit(
        key,
        options.maxRequests,
        options.windowMs
      );
      if (!result.allowed) {
        next(
          new TooManyRequestsError(
            options.message ??
              `Rate limit exceeded: max ${options.maxRequests} requests per ${Math.round(
                options.windowMs / 1000
              )} seconds.`,
            result.retryAfterSeconds
          )
        );
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
