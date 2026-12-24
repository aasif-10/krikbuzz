import { Prisma } from '@prisma/client';
import { prisma } from '../config/db';
import { getCurrentOverNumber, type PredictionBucket } from '../utils/cricket';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors';
import type { WsLeaderboardEntry } from '../websocket/types';

export async function submitPrediction(input: {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}) {
  const { matchId, userId, innings, over, bucket } = input;

  try {
    return await prisma.$transaction(async (tx) => {
      // Serialize with simulator over-locking by locking match_state row.
      const stateRows = await tx.$queryRaw<
        Array<{
          match_id: string;
          cycle: number;
          innings: number;
          legal_balls: number;
        }>
      >`SELECT match_id, cycle, innings, legal_balls FROM match_state WHERE match_id = ${matchId} FOR UPDATE`;

      if (stateRows.length === 0) {
        throw new NotFoundError(`Match '${matchId}' not found`);
      }

      const match = await tx.match.findUnique({
        where: { id: matchId },
        select: { oversPerInnings: true },
      });
      if (!match) {
        throw new NotFoundError(`Match '${matchId}' not found`);
      }

      if (over < 1 || over > match.oversPerInnings) {
        throw new BadRequestError(
          `Over must be between 1 and ${match.oversPerInnings}`
        );
      }

      const state = stateRows[0];
      if (state.innings > innings) {
        throw new ConflictError(
          `Innings ${innings} has already completed. Predictions for this innings are locked.`
        );
      }

      if (state.innings === innings) {
        const currentOver = getCurrentOverNumber(state.legal_balls);
        if (over < currentOver) {
          throw new ConflictError(
            `Over ${over} of innings ${innings} has already completed. Predictions are locked.`
          );
        }

        const existingLock = await tx.overLock.findUnique({
          where: {
            matchId_cycle_innings_over: {
              matchId,
              cycle: state.cycle,
              innings,
              over,
            },
          },
        });
        if (existingLock) {
          throw new ConflictError(
            `Over ${over} of innings ${innings} has already started. Predictions are locked.`
          );
        }
      }

      const prediction = await tx.prediction.create({
        data: {
          matchId,
          userId,
          cycle: state.cycle,
          innings,
          over,
          bucket,
        },
      });

      return {
        id: prediction.id,
        match_id: prediction.matchId,
        cycle: prediction.cycle,
        innings: prediction.innings,
        over: prediction.over,
        bucket: prediction.bucket as PredictionBucket,
        created_at: prediction.createdAt.toISOString(),
      };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError(
        'You have already submitted a prediction for this innings and over'
      );
    }
    throw err;
  }
}

export async function getUserPredictions(matchId: string, userId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const predictions = await prisma.prediction.findMany({
    where: { matchId, userId },
    include: { score: true },
    orderBy: [{ createdAt: 'desc' }],
    take: 50,
  });

  return predictions.map((p) => ({
    id: p.id,
    cycle: p.cycle,
    innings: p.innings,
    over: p.over,
    bucket: p.bucket as PredictionBucket,
    created_at: p.createdAt.toISOString(),
    score: p.score
      ? {
          actual_runs: p.score.actualRuns,
          actual_bucket: p.score.actualBucket as PredictionBucket,
          points: p.score.points,
          scored_at: p.score.createdAt.toISOString(),
        }
      : null,
  }));
}

export async function getLeaderboard(matchId: string): Promise<WsLeaderboardEntry[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  return queryLeaderboardRows(matchId);
}

export async function queryLeaderboardRows(matchId: string): Promise<WsLeaderboardEntry[]> {
  const scores = await prisma.predictionScore.findMany({
    where: { matchId },
    include: {
      user: {
        select: { id: true, name: true },
      },
    },
  });

  const totals = new Map<
    string,
    {
      userId: string;
      name: string;
      totalPoints: number;
      correctPredictions: number;
      adjacentPredictions: number;
      totalPredictions: number;
    }
  >();

  for (const row of scores) {
    let entry = totals.get(row.userId);
    if (!entry) {
      entry = {
        userId: row.userId,
        name: row.user.name,
        totalPoints: 0,
        correctPredictions: 0,
        adjacentPredictions: 0,
        totalPredictions: 0,
      };
      totals.set(row.userId, entry);
    }
    entry.totalPoints += row.points;
    entry.totalPredictions += 1;
    if (row.points === 10) entry.correctPredictions += 1;
    if (row.points === 3) entry.adjacentPredictions += 1;
  }

  const sorted = Array.from(totals.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.correctPredictions !== a.correctPredictions)
      return b.correctPredictions - a.correctPredictions;
    return a.name.localeCompare(b.name);
  });

  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}
