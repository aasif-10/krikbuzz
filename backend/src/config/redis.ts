import Redis from 'ioredis';
import { env } from './env';
import { logger } from './logger';

let redisPub: Redis | null = null;
let redisSub: Redis | null = null;
let redisPubReady = false;
let redisSubReady = false;

export function getRedisPub(): Redis | null {
  return redisPub && redisPubReady ? redisPub : null;
}

export function getRedisSub(): Redis | null {
  return redisSub && redisSubReady ? redisSub : null;
}

export function isRedisPubSubReady(): boolean {
  return Boolean(redisPub && redisSub && redisPubReady && redisSubReady);
}

export async function initRedis(): Promise<boolean> {
  if (!env.REDIS_URL) {
    logger.info('REDIS_URL not set; running with in-memory EventBus and rate limiter');
    return false;
  }

  const commonOptions = {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    connectTimeout: 4000,
    retryStrategy(times: number) {
      if (times > 5) {
        return null; // Stop retrying endlessly if Redis is down in dev
      }
      return Math.min(times * 500, 3000);
    },
  };

  try {
    redisPub = new Redis(env.REDIS_URL, commonOptions);
    redisSub = new Redis(env.REDIS_URL, commonOptions);

    redisPub.on('ready', () => {
      redisPubReady = true;
      logger.info('Redis pub/command client ready');
    });
    redisPub.on('close', () => {
      redisPubReady = false;
    });
    redisPub.on('error', (err) => {
      redisPubReady = false;
      logger.warn('Redis pub client error', { error: err.message });
    });

    redisSub.on('ready', () => {
      redisSubReady = true;
      logger.info('Redis subscriber client ready');
    });
    redisSub.on('close', () => {
      redisSubReady = false;
    });
    redisSub.on('error', (err) => {
      redisSubReady = false;
      logger.warn('Redis sub client error', { error: err.message });
    });

    await Promise.all([redisPub.connect(), redisSub.connect()]);
    return isRedisPubSubReady();
  } catch (err) {
    logger.warn('Redis unreachable; falling back to single-instance EventBus & rate limiter', {
      error: err instanceof Error ? err.message : String(err),
    });
    await closeRedis();
    return false;
  }
}

export async function closeRedis(): Promise<void> {
  const toClose: Promise<unknown>[] = [];
  if (redisSub) {
    redisSub.removeAllListeners();
    toClose.push(redisSub.quit().catch(() => redisSub?.disconnect()));
    redisSub = null;
    redisSubReady = false;
  }
  if (redisPub) {
    redisPub.removeAllListeners();
    toClose.push(redisPub.quit().catch(() => redisPub?.disconnect()));
    redisPub = null;
    redisPubReady = false;
  }
  await Promise.all(toClose);
}
