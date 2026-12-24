import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { closeRedis, initRedis, isRedisPubSubReady } from '../../src/config/redis';
import { eventBus } from '../../src/services/eventBus';
import { checkSlidingWindowRateLimit } from '../../src/middleware/rateLimit';

describe('Redis Pub/Sub and distributed rate limiting (requires running Redis)', () => {
  const testMatchId = `test-redis-${Date.now()}`;
  let peerSub: Redis;

  beforeAll(async () => {
    const ready = await initRedis();
    if (!ready || !isRedisPubSubReady()) {
      throw new Error('Redis is not reachable on REDIS_URL');
    }
    await eventBus.attachRedisSubscriber();
    peerSub = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
    await peerSub.psubscribe('krikbuzz:events:*');
  });

  afterAll(async () => {
    eventBus.resetRedisFlag();
    await peerSub?.quit().catch(() => {});
    await closeRedis();
  });

  it('publishes events via Redis Pub/Sub to both local and peer backend instances without duplicates', async () => {
    expect(eventBus.getMode()).toBe('redis-pubsub');

    const localReceived: number[] = [];
    const peerReceived: number[] = [];

    const unsub = eventBus.subscribe(testMatchId, (ev) => {
      if (ev.type === 'ball') localReceived.push(ev.seq);
    });

    peerSub.on('pmessage', (_pattern, _channel, raw) => {
      const env = JSON.parse(raw) as { matchId: string; event: { type: string; seq?: number } };
      if (env.matchId === testMatchId && env.event.type === 'ball' && env.event.seq) {
        peerReceived.push(env.event.seq);
      }
    });

    await eventBus.publish(testMatchId, {
      type: 'ball',
      seq: 42,
      cycle: 1,
      innings: 1,
      over: 7,
      ball: 6,
      batter: 'Aarav Sharma',
      bowler: 'Mohit Yadav',
      runs: 6,
      extras: 0,
      extra_type: null,
      total_runs: 6,
      is_wicket: false,
      wicket_type: null,
      dismissed_player: null,
      is_legal: true,
      score_total: 64,
      score_wickets: 2,
      score_legal_balls: 42,
      overs: '7.0',
      run_rate: 9.14,
      badge: '6',
      commentary: null,
      commentary_status: 'pending',
      created_at: new Date().toISOString(),
    });

    await new Promise((r) => setTimeout(r, 150));
    unsub();

    expect(localReceived).toEqual([42]);
    expect(peerReceived).toEqual([42]);
  });

  it('executes atomic Lua sliding-window rate limiting on Redis', async () => {
    const key = `redis-rl-test-${Date.now()}`;
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      const res = await checkSlidingWindowRateLimit(key, 5, 10_000, now + i * 10);
      expect(res.allowed).toBe(true);
      expect(res.backend).toBe('redis');
    }
    const sixth = await checkSlidingWindowRateLimit(key, 5, 10_000, now + 100);
    expect(sixth.allowed).toBe(false);
    expect(sixth.backend).toBe('redis');
  });
});
