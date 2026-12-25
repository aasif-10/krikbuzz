import http from 'node:http';
import { createApp } from './app';
import { disconnectDb } from './config/db';
import { env } from './config/env';
import { logger } from './config/logger';
import { closeRedis, initRedis } from './config/redis';
import { eventBus } from './services/eventBus';
import { getAiProvider } from './services/ai/provider';
import { simulatorManager } from './simulator/manager';
import { MatchWebSocketServer } from './websocket/server';
import { ensureSeedData } from './services/seedService';
import { commentaryWorker } from './workers/commentaryWorker';

async function bootstrap(): Promise<void> {
  // 1. Ensure admin user and continuous demo match exist in PostgreSQL.
  try {
    await ensureSeedData();
    logger.info('Seed data verified', { demoMatchId: env.DEMO_MATCH_ID });
  } catch (err) {
    logger.error('Database seed failed at startup. Is PostgreSQL running and migrated?', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  }

  // 2. Initialize optional Redis Pub/Sub and distributed rate limiting.
  const redisConnected = await initRedis();
  if (redisConnected) {
    await eventBus.attachRedisSubscriber();
  }

  // 3. Log AI provider readiness honestly.
  const ai = getAiProvider();
  logger.info('AI provider initialized', {
    provider: ai.name,
    model: ai.model,
    configured: ai.isConfigured,
  });

  // 4. Create HTTP server + native `ws` WebSocket server at /ws.
  const app = createApp();
  const httpServer = http.createServer(app);
  const wsServer = new MatchWebSocketServer(httpServer);
  commentaryWorker.setViewerCheck((matchId) => wsServer.getConnectedCount(matchId) > 0);

  await new Promise<void>((resolve) => {
    httpServer.listen(env.PORT, '0.0.0.0', () => resolve());
  });

  logger.info('Krikbuzz Live backend listening', {
    port: env.PORT,
    instanceId: env.INSTANCE_ID,
    eventBusMode: eventBus.getMode(),
    wsPath: '/ws',
  });

  // 5. Auto-start the single active demo simulator (protected by PG advisory lock).
  if (env.SIMULATOR_AUTOSTART) {
    const simResult = await simulatorManager.ensureStarted(
      env.DEMO_MATCH_ID,
      env.SIMULATOR_INTERVAL_MS
    );
    logger.info('Demo simulator startup check complete', {
      matchId: env.DEMO_MATCH_ID,
      ...simResult,
    });
  }

  // 6. Graceful shutdown.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down gracefully', { signal });
    await simulatorManager.shutdownAll();
    await wsServer.close();
    eventBus.resetRedisFlag();
    await closeRedis();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await disconnectDb();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error('Fatal startup error', {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  process.exit(1);
});
