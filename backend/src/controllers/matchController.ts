import type { Request, Response } from 'express';
import { z } from 'zod';
import { getBallsSince, getMatchDetails, listMatches } from '../services/matchService';
import { simulatorManager } from '../simulator/manager';
import { env } from '../config/env';

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
});

export const simulateBodySchema = z
  .object({
    action: z.enum(['start', 'resume', 'pause', 'status']).default('start'),
    intervalMs: z.coerce.number().int().min(200).max(30000).optional(),
  })
  .optional();

export async function handleListMatches(_req: Request, res: Response): Promise<void> {
  const matches = await listMatches();
  res.status(200).json({ matches });
}

export async function handleGetMatch(req: Request, res: Response): Promise<void> {
  const match = await getMatchDetails(req.params.id);
  res.status(200).json(match);
}

export async function handleGetBalls(req: Request, res: Response): Promise<void> {
  const { since } = req.query as unknown as z.infer<typeof ballsQuerySchema>;
  const balls = await getBallsSince(req.params.id, since);
  res.status(200).json({ balls });
}

export async function handleSimulate(req: Request, res: Response): Promise<void> {
  const matchId = req.params.id;
  const body = (req.body ?? {}) as { action?: 'start' | 'resume' | 'pause' | 'status'; intervalMs?: number };
  const action = body.action ?? 'start';

  if (action === 'pause') {
    const result = await simulatorManager.pause(matchId);
    res.status(200).json({ matchId, ...result, runningLocally: false });
    return;
  }

  if (action === 'status') {
    res.status(200).json({
      matchId,
      runningLocally: simulatorManager.isRunningLocally(matchId),
    });
    return;
  }

  const intervalMs = body.intervalMs ?? env.SIMULATOR_INTERVAL_MS;
  const result = await simulatorManager.ensureStarted(matchId, intervalMs);
  res.status(200).json({ matchId, ...result });
}
