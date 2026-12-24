import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  getLeaderboard,
  getUserPredictions,
  submitPrediction,
} from '../services/predictionService';
import { PREDICTION_BUCKETS } from '../utils/cricket';
import { UnauthorizedError } from '../utils/errors';

export const createPredictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1),
  bucket: z.enum(PREDICTION_BUCKETS),
});

export async function handleSubmitPrediction(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const body = req.body as z.infer<typeof createPredictionSchema>;
  const prediction = await submitPrediction({
    matchId: req.params.id,
    userId: req.user.id,
    innings: body.innings,
    over: body.over,
    bucket: body.bucket,
  });
  res.status(201).json({ prediction });
}

export async function handleGetUserPredictions(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const predictions = await getUserPredictions(req.params.id, req.user.id);
  res.status(200).json({ predictions });
}

export async function handleGetLeaderboard(req: Request, res: Response): Promise<void> {
  const leaderboard = await getLeaderboard(req.params.id);
  res.status(200).json({
    matchId: req.params.id,
    leaderboard,
  });
}
