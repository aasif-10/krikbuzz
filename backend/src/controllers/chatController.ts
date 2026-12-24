import type { Request, Response } from 'express';
import { z } from 'zod';
import { getChatHistory, postChatMessage } from '../services/chatService';
import { UnauthorizedError } from '../utils/errors';

export const createChatSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(400, 'Message is too long (max 400 chars)'),
});

export const chatQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export async function handlePostChat(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const { text } = req.body as z.infer<typeof createChatSchema>;
  const message = await postChatMessage({
    matchId: req.params.id,
    user: req.user,
    text,
  });
  res.status(201).json({ message });
}

export async function handleGetChat(req: Request, res: Response): Promise<void> {
  const { limit } = req.query as unknown as z.infer<typeof chatQuerySchema>;
  const messages = await getChatHistory(req.params.id, limit);
  res.status(200).json({ messages });
}
