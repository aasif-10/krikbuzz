import { prisma } from '../config/db';
import type { AuthUser } from '../middleware/auth';
import { NotFoundError, UnprocessableEntityError } from '../utils/errors';
import { moderateChatMessage } from './ai/moderationService';
import { eventBus } from './eventBus';

export async function postChatMessage(input: {
  matchId: string;
  user: AuthUser;
  text: string;
}) {
  const { matchId, user, text } = input;

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  // Run moderation BEFORE saving or broadcasting.
  // Throws ServiceUnavailableError (503) if LLM moderation is unavailable.
  const moderation = await moderateChatMessage(text);
  if (!moderation.allowed) {
    throw new UnprocessableEntityError(
      'Message rejected by chat moderation',
      { reason: moderation.reason, provider: moderation.provider }
    );
  }

  const saved = await prisma.chatMessage.create({
    data: {
      matchId,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      text: text.trim(),
      moderationStatus: 'approved',
      moderationProvider: moderation.provider,
    },
  });

  const dto = {
    id: saved.id,
    userId: saved.userId,
    userName: saved.userName,
    userRole: saved.userRole,
    text: saved.text,
    createdAt: saved.createdAt.toISOString(),
  };

  await eventBus.publish(matchId, {
    type: 'chat',
    matchId,
    message: dto,
  });

  return dto;
}

export async function getChatHistory(matchId: string, limit = 50) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const safeLimit = Math.min(200, Math.max(1, limit));
  const messages = await prisma.chatMessage.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: safeLimit,
  });

  return messages.reverse().map((m) => ({
    id: m.id,
    userId: m.userId,
    userName: m.userName,
    userRole: m.userRole,
    text: m.text,
    createdAt: m.createdAt.toISOString(),
  }));
}
