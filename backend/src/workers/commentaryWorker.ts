import { prisma } from '../config/db';
import { env } from '../config/env';
import { logger } from '../config/logger';
import {
  generateBallCommentary,
  generateInningsHighlights,
  type BallCommentaryInput,
} from '../services/ai/commentaryService';
import { getAiProvider } from '../services/ai/provider';
import { eventBus } from '../services/eventBus';
import { computeInningsScorecard } from '../services/matchService';
import { formatOvers } from '../utils/cricket';

interface CommentaryJob {
  ballId: string;
  matchId: string;
  seq: number;
  payload: BallCommentaryInput;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class AsyncCommentaryWorker {
  private queue: CommentaryJob[] = [];
  private activeCount = 0;
  private maxConcurrency = env.AI_COMMENTARY_CONCURRENCY;
  private maxRetries = env.AI_COMMENTARY_MAX_RETRIES;

  enqueueBallCommentary(job: CommentaryJob): void {
    // Cap backlog so sustained outages cannot grow heap unboundedly
    if (this.queue.length > 500) {
      const dropped = this.queue.shift();
      if (dropped) {
        logger.warn('Commentary queue full; dropping oldest job', {
          matchId: dropped.matchId,
          seq: dropped.seq,
        });
      }
    }
    this.queue.push(job);
    this.drain();
  }

  private drain(): void {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.activeCount += 1;
      void this.processBallJob(job).finally(() => {
        this.activeCount -= 1;
        this.drain();
      });
    }
  }

  private async processBallJob(job: CommentaryJob): Promise<void> {
    const provider = getAiProvider();
    if (!provider.isConfigured) {
      const errorMsg = 'No AI provider key configured (GEMINI_API_KEY / GROQ_API_KEY)';
      try {
        await prisma.ball.update({
          where: { id: job.ballId },
          data: {
            commentaryStatus: 'unavailable',
            commentaryError: errorMsg,
          },
        });
        await eventBus.publish(job.matchId, {
          type: 'commentary',
          matchId: job.matchId,
          seq: job.seq,
          commentary: null,
          commentary_status: 'unavailable',
          error: errorMsg,
        });
      } catch (err) {
        logger.error('Failed to mark commentary unavailable', {
          matchId: job.matchId,
          seq: job.seq,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    let lastError = 'Unknown commentary error';
    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
      try {
        const commentary = await generateBallCommentary(job.payload, provider);
        await prisma.ball.update({
          where: { id: job.ballId },
          data: {
            commentary,
            commentaryStatus: 'generated',
            commentaryAttempts: attempt,
            commentaryError: null,
          },
        });
        await eventBus.publish(job.matchId, {
          type: 'commentary',
          matchId: job.matchId,
          seq: job.seq,
          commentary,
          commentary_status: 'generated',
        });
        return;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        logger.warn('AI ball commentary attempt failed', {
          matchId: job.matchId,
          seq: job.seq,
          attempt,
          error: lastError,
        });
        if (attempt <= this.maxRetries) {
          const backoffMs = Math.min(4000, 400 * 2 ** (attempt - 1));
          await sleep(backoffMs);
        }
      }
    }

    try {
      await prisma.ball.update({
        where: { id: job.ballId },
        data: {
          commentaryStatus: 'failed',
          commentaryAttempts: this.maxRetries + 1,
          commentaryError: lastError.slice(0, 500),
        },
      });
      await eventBus.publish(job.matchId, {
        type: 'commentary',
        matchId: job.matchId,
        seq: job.seq,
        commentary: null,
        commentary_status: 'failed',
        error: 'AI commentary temporarily unavailable',
      });
    } catch (err) {
      logger.error('Failed to persist commentary failure state', {
        matchId: job.matchId,
        seq: job.seq,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Bonus feature: asynchronously generates 3 grounded highlights when an innings finishes.
   */
  enqueueInningsSummary(summaryId: string, matchId: string, cycle: number, innings: number): void {
    void this.processInningsSummary(summaryId, matchId, cycle, innings);
  }

  private async processInningsSummary(
    summaryId: string,
    matchId: string,
    cycle: number,
    innings: number
  ): Promise<void> {
    try {
      const summary = await prisma.inningsSummary.findUnique({ where: { id: summaryId } });
      if (!summary) return;

      const balls = await prisma.ball.findMany({
        where: { matchId, cycle, innings },
        orderBy: { seq: 'asc' },
      });
      const sc = computeInningsScorecard(balls);
      const topBatters = [...sc.batters]
        .sort((a, b) => b.runs - a.runs)
        .slice(0, 3)
        .map((b) => ({ name: b.name, runs: b.runs, balls: b.balls }));
      const topBowlers = [...sc.bowlers]
        .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
        .slice(0, 3)
        .map((b) => ({ name: b.name, wickets: b.wickets, runs: b.runs, overs: b.overs }));
      const fours = balls.filter(
        (b) => b.runs === 4 && b.extraType !== 'bye' && b.extraType !== 'legbye'
      ).length;
      const sixes = balls.filter(
        (b) => b.runs === 6 && b.extraType !== 'bye' && b.extraType !== 'legbye'
      ).length;

      let highlights: string[] = [];
      const provider = getAiProvider();
      if (provider.isConfigured) {
        try {
          highlights = await generateInningsHighlights(
            {
              battingTeam: summary.battingTeam,
              bowlingTeam: summary.bowlingTeam,
              totalRuns: summary.totalRuns,
              wickets: summary.wickets,
              overs: formatOvers(summary.legalBalls),
              topBatters,
              topBowlers,
              boundaries: { fours, sixes },
              extras: summary.extrasTotal,
            },
            provider
          );
        } catch (err) {
          logger.warn('AI innings highlights generation failed; falling back to stats summary', {
            summaryId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (highlights.length === 0) {
        highlights = [
          `${summary.battingTeam} posted ${summary.totalRuns}/${summary.wickets} in ${formatOvers(summary.legalBalls)} overs.`,
          topBatters[0]
            ? `Top scorer: ${topBatters[0].name} with ${topBatters[0].runs} (${topBatters[0].balls}).`
            : `Extras contributed ${summary.extrasTotal} runs.`,
          topBowlers[0]
            ? `Best bowling: ${topBowlers[0].name} with ${topBowlers[0].wickets}/${topBowlers[0].runs} in ${topBowlers[0].overs} overs.`
            : `Boundaries hit: ${fours} fours and ${sixes} sixes.`,
        ];
      }

      await prisma.inningsSummary.update({
        where: { id: summaryId },
        data: { highlights },
      });

      await eventBus.publish(matchId, {
        type: 'innings_summary',
        matchId,
        cycle,
        innings,
        battingTeam: summary.battingTeam,
        bowlingTeam: summary.bowlingTeam,
        totalRuns: summary.totalRuns,
        wickets: summary.wickets,
        overs: formatOvers(summary.legalBalls),
        resultText: summary.resultText,
        highlights,
      });
    } catch (err) {
      logger.error('Innings summary background job failed', {
        summaryId,
        matchId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  getQueueDepth(): number {
    return this.queue.length + this.activeCount;
  }
}

export const commentaryWorker = new AsyncCommentaryWorker();
