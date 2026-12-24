import type { Request, Response } from 'express';
import { z } from 'zod';
import { askTheMatch } from '../services/ai/askService';

export const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, 'Question must be at least 2 characters')
    .max(300, 'Question is too long'),
});

export async function handleAskMatch(req: Request, res: Response): Promise<void> {
  const { question } = req.body as z.infer<typeof askSchema>;
  const result = await askTheMatch(req.params.id, question);
  res.status(200).json(result);
}
