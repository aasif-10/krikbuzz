import { describe, expect, it, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  requireAuth,
  requireRole,
  signAuthToken,
  verifyAuthToken,
} from '../../src/middleware/auth';
import {
  checkSlidingWindowRateLimit,
  resetMemoryRateLimits,
} from '../../src/middleware/rateLimit';
import { ForbiddenError, UnauthorizedError } from '../../src/utils/errors';

function runMiddleware(
  mw: (req: Request, res: Response, next: NextFunction) => void,
  req: Partial<Request>
): Promise<unknown> {
  return new Promise((resolve) => {
    mw(req as Request, {} as Response, (err?: unknown) => resolve(err ?? null));
  });
}

describe('auth middleware and rate limiting', () => {
  beforeEach(() => {
    resetMemoryRateLimits();
  });

  it('signs and verifies JWT tokens preserving role and identity', () => {
    const token = signAuthToken({
      id: 'u-123',
      email: 'fan@example.com',
      name: 'Fan One',
      role: 'fan',
    });
    const decoded = verifyAuthToken(token);
    expect(decoded).toEqual({
      id: 'u-123',
      email: 'fan@example.com',
      name: 'Fan One',
      role: 'fan',
    });
  });

  it('rejects missing or invalid bearer tokens with 401', async () => {
    const errMissing = await runMiddleware(requireAuth, { headers: {} });
    expect(errMissing).toBeInstanceOf(UnauthorizedError);

    const errBad = await runMiddleware(requireAuth, {
      headers: { authorization: 'Bearer not-a-real-jwt' },
    });
    expect(errBad).toBeInstanceOf(UnauthorizedError);
  });

  it('enforces fan vs admin role authorization strictly', async () => {
    const fanReq: Partial<Request> = {
      user: { id: '1', email: 'fan@x.com', name: 'Fan', role: 'fan' },
    };
    const adminReq: Partial<Request> = {
      user: { id: '2', email: 'admin@x.com', name: 'Admin', role: 'admin' },
    };

    const fanErr = await runMiddleware(requireRole('admin'), fanReq);
    expect(fanErr).toBeInstanceOf(ForbiddenError);

    const adminErr = await runMiddleware(requireRole('admin'), adminReq);
    expect(adminErr).toBeNull();
  });

  it('enforces max 5 messages per 10 seconds sliding window', async () => {
    const base = 1_000_000;
    for (let i = 0; i < 5; i++) {
      const r = await checkSlidingWindowRateLimit('chat:user-1', 5, 10_000, base + i * 500);
      expect(r.allowed).toBe(true);
    }

    // 6th message within 10s must be blocked
    const blocked = await checkSlidingWindowRateLimit('chat:user-1', 5, 10_000, base + 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // Different user has independent quota
    const otherUser = await checkSlidingWindowRateLimit('chat:user-2', 5, 10_000, base + 3000);
    expect(otherUser.allowed).toBe(true);

    // After first request ages out (>10s), user-1 can send again
    const recovered = await checkSlidingWindowRateLimit('chat:user-1', 5, 10_000, base + 10_001);
    expect(recovered.allowed).toBe(true);
  });
});
