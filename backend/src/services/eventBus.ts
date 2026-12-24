import type { WsServerEvent } from '../websocket/types';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getRedisPub, getRedisSub, isRedisPubSubReady } from '../config/redis';

type EventHandler = (event: WsServerEvent) => void;

const CHANNEL_PREFIX = 'krikbuzz:events:';
const CHANNEL_PATTERN = `${CHANNEL_PREFIX}*`;

interface PubSubEnvelope {
  instanceId: string;
  matchId: string;
  event: WsServerEvent;
}

class MatchEventBus {
  private subscribers = new Map<string, Set<EventHandler>>();
  private redisSubscribed = false;

  async attachRedisSubscriber(): Promise<void> {
    const sub = getRedisSub();
    if (!sub || this.redisSubscribed) return;

    sub.on('pmessage', (_pattern: string, channel: string, message: string) => {
      try {
        const parsed = JSON.parse(message) as PubSubEnvelope;
        const matchId = parsed.matchId || channel.slice(CHANNEL_PREFIX.length);
        this.emitLocal(matchId, parsed.event);
      } catch (err) {
        logger.error('Failed to parse Redis Pub/Sub event', {
          channel,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    await sub.psubscribe(CHANNEL_PATTERN);
    this.redisSubscribed = true;
    logger.info('EventBus subscribed to Redis pattern', { pattern: CHANNEL_PATTERN });
  }

  subscribe(matchId: string, handler: EventHandler): () => void {
    let set = this.subscribers.get(matchId);
    if (!set) {
      set = new Set();
      this.subscribers.set(matchId, set);
    }
    set.add(handler);
    return () => {
      const current = this.subscribers.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.subscribers.delete(matchId);
      }
    };
  }

  private emitLocal(matchId: string, event: WsServerEvent): void {
    const set = this.subscribers.get(matchId);
    if (!set || set.size === 0) return;
    for (const handler of set) {
      try {
        handler(event);
      } catch (err) {
        logger.error('EventBus subscriber handler threw', {
          matchId,
          eventType: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  /**
   * Publishes an event to all backend instances via Redis Pub/Sub when active.
   * Crucially, when Redis Pub/Sub is active we do NOT emit locally as well,
   * because Redis delivers the message back to this instance via pmessage.
   */
  async publish(matchId: string, event: WsServerEvent): Promise<void> {
    if (isRedisPubSubReady() && this.redisSubscribed) {
      const pub = getRedisPub();
      if (pub) {
        try {
          const envelope: PubSubEnvelope = {
            instanceId: env.INSTANCE_ID,
            matchId,
            event,
          };
          await pub.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(envelope));
          return;
        } catch (err) {
          logger.warn('Redis publish failed; falling back to local broadcast', {
            matchId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
    this.emitLocal(matchId, event);
  }

  resetRedisFlag(): void {
    this.redisSubscribed = false;
  }

  getMode(): 'redis-pubsub' | 'in-memory' {
    return isRedisPubSubReady() && this.redisSubscribed ? 'redis-pubsub' : 'in-memory';
  }
}

export const eventBus = new MatchEventBus();
