import { prisma } from '../config/db';
import { env } from '../config/env';
import { logger } from '../config/logger';
import {
  generateBallCommentary,
  generateInningsHighlights,
  type BallCommentaryInput,
} from '../services/ai/commentaryService';
import { AiUnavailableError, getAiProvider } from '../services/ai/provider';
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
  private cooldownUntilMs = 0;
  private cooldownLogEmitted = false;
  private viewerCheckFn: ((matchId: string) => boolean) | null = null;

  /**
   * Optionally wires a live WebSocket viewer-count predicate so idle matches
   * can skip burning LLM quota when AI_COMMENTARY_ONLY_WHEN_VIEWERS=true.
   */
  setViewerCheck(fn: (matchId: string) => boolean): void {
    this.viewerCheckFn = fn;
  }

  private isCoolingDown(): boolean {
    if (Date.now() < this.cooldownUntilMs) {
      return true;
    }
    if (this.cooldownLogEmitted) {
      this.cooldownLogEmitted = false;
      logger.info('AI commentary cooldown ended; resuming generation');
    }
    return false;
  }

  private enterCooldown(reason: string): void {
    const cooldownMs = env.AI_RATE_LIMIT_COOLDOWN_MS;
    this.cooldownUntilMs = Date.now() + cooldownMs;
    if (!this.cooldownLogEmitted) {
      this.cooldownLogEmitted = true;
      logger.warn('AI commentary rate-limited; entering circuit-breaker cooldown', {
        cooldownSeconds: Math.round(cooldownMs / 1000),
        reason: reason.slice(0, 220),
      });
    }
  }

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

  private async markUnavailable(
    job: CommentaryJob,
    status: 'unavailable' | 'failed',
    errorMsg: string,
    attempts = 0
  ): Promise<void> {
    try {
      await prisma.ball.update({
        where: { id: job.ballId },
        data: {
          commentaryStatus: status,
          commentaryAttempts: attempts,
          commentaryError: errorMsg.slice(0, 500),
        },
      });
      await eventBus.publish(job.matchId, {
        type: 'commentary',
        matchId: job.matchId,
        seq: job.seq,
        commentary: null,
        commentary_status: status,
        error: errorMsg,
      });
    } catch (err) {
      logger.error('Failed to persist commentary status update', {
        matchId: job.matchId,
        seq: job.seq,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async processBallJob(job: CommentaryJob): Promise<void> {
    const provider = getAiProvider();
    if (!provider.isConfigured) {
      await this.markUnavailable(
        job,
        'unavailable',
        'No AI provider key configured (GEMINI_API_KEY / GROQ_API_KEY)'
      );
      return;
    }

    if (env.AI_COMMENTARY_ONLY_WHEN_VIEWERS && this.viewerCheckFn && !this.viewerCheckFn(job.matchId)) {
      await this.markUnavailable(
        job,
        'unavailable',
        'Skipped while no live viewers are connected'
      );
      return;
    }

    if (this.isCoolingDown()) {
      await this.markUnavailable(
        job,
        'unavailable',
        'AI commentary temporarily paused (provider rate limit cooldown)'
      );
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

        // Do NOT retry HTTP 429 quota/rate-limit errors — retrying amplifies traffic
        // against the provider quota and starves Moderation / Ask the Match.
        const isRateLimited =
          (err instanceof AiUnavailableError && err.statusCode === 429) ||
          /HTTP 429|rate limit|exceeded your current quota/i.test(lastError);
        if (isRateLimited) {
          this.enterCooldown(lastError);
          await this.markUnavailable(
            job,
            'failed',
            'AI commentary paused temporarily due to provider rate limit',
            attempt
          );
          return;
        }

        // Do NOT retry permanent client errors (e.g., 400, 401, 403, 404 bad model)
        const isPermanentClientError =
          err instanceof AiUnavailableError &&
          typeof err.statusCode === 'number' &&
          err.statusCode >= 400 &&
          err.statusCode < 500;
        if (isPermanentClientError) {
          logger.error('AI commentary failed with non-retryable client error', {
            matchId: job.matchId,
            seq: job.seq,
            statusCode: err.statusCode,
            error: lastError.slice(0, 300),
          });
          await this.markUnavailable(
            job,
            'failed',
            `AI provider rejected request (HTTP ${err.statusCode})`,
            attempt
          );
          return;
        }

        logger.warn('AI ball commentary attempt failed', {
          matchId: job.matchId,
          seq: job.seq,
          attempt,
          error: lastError.slice(0, 300),
        });
        if (attempt <= this.maxRetries) {
          const backoffMs = Math.min(4000, 400 * 2 ** (attempt - 1));
          await sleep(backoffMs);
        }
      }
    }

    await this.markUnavailable(
      job,
      'failed',
      'AI commentary temporarily unavailable',
      this.maxRetries + 1
    );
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
      if (provider.isConfigured && !this.isCoolingDown()) {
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

  isInCooldown(): boolean {
    return this.isCoolingDown();
  }
}

export const commentaryWorker = new AsyncCommentaryWorker();
