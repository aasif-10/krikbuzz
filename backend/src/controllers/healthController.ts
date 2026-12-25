import type { Request, Response } from 'express';
import { prisma } from '../config/db';
import { env } from '../config/env';
import { getAiProvider } from '../services/ai/provider';
import { eventBus } from '../services/eventBus';
import { simulatorManager } from '../simulator/manager';
import { commentaryWorker } from '../workers/commentaryWorker';

export function getHealth(_req: Request, res: Response): void {
  res.status(200).json({ status: 'ok' });
}

export async function getHealthDetails(_req: Request, res: Response): Promise<void> {
  let dbStatus: 'connected' | 'error' = 'connected';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbStatus = 'error';
  }

  const ai = getAiProvider();
  res.status(dbStatus === 'connected' ? 200 : 503).json({
    status: dbStatus === 'connected' ? 'ok' : 'degraded',
    instanceId: env.INSTANCE_ID,
    uptimeSeconds: Math.round(process.uptime()),
    database: dbStatus,
    eventBus: eventBus.getMode(),
    aiProvider: {
      name: ai.name,
      model: ai.model,
      configured: ai.isConfigured,
    },
    simulatorsActiveLocally: simulatorManager.getActiveMatchIds(),
    commentaryQueueDepth: commentaryWorker.getQueueDepth(),
    commentaryCoolingDown: commentaryWorker.isInCooldown(),
  });
}
