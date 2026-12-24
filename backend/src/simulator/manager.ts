import type { Client } from 'pg';
import { createDedicatedPgClient, prisma } from '../config/db';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { eventBus } from '../services/eventBus';
import { hashStringToLockId } from '../utils/cricket';
import { NotFoundError } from '../utils/errors';
import { simulateNextBall } from './engine';

interface ActiveSimulatorHandle {
  matchId: string;
  lockClient: Client;
  lockId: number;
  timer: NodeJS.Timeout;
  runningTick: boolean;
  intervalMs: number;
}

/**
 * Ensures only ONE simulator loop runs per match across any number of backend
 * instances by acquiring a session-level PostgreSQL advisory lock on a dedicated
 * pg.Client connection. If the owning instance crashes, PostgreSQL automatically
 * releases the lock and another instance takes over on its next retry tick.
 */
class SimulatorManager {
  private handles = new Map<string, ActiveSimulatorHandle>();
  private retryTimers = new Map<string, NodeJS.Timeout>();
  private stopped = false;

  async ensureStarted(matchId: string, intervalMs = env.SIMULATOR_INTERVAL_MS): Promise<{
    started: boolean;
    alreadyRunning: boolean;
    heldByThisInstance: boolean;
    status: 'live' | 'paused' | 'completed';
  }> {
    this.stopped = false;
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, status: true },
    });
    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    if (match.status !== 'live') {
      await prisma.match.update({
        where: { id: matchId },
        data: { status: 'live' },
      });
      await eventBus.publish(matchId, {
        type: 'match_status',
        matchId,
        status: 'live',
      });
    }

    if (this.handles.has(matchId)) {
      return {
        started: false,
        alreadyRunning: true,
        heldByThisInstance: true,
        status: 'live',
      };
    }

    const acquired = await this.tryAcquireAndRun(matchId, intervalMs);
    if (!acquired) {
      // Another instance currently holds the advisory lock; keep a watcher so we
      // fail over automatically if that instance disconnects.
      this.ensureFailoverWatcher(matchId, intervalMs);
      return {
        started: false,
        alreadyRunning: true,
        heldByThisInstance: false,
        status: 'live',
      };
    }

    return {
      started: true,
      alreadyRunning: false,
      heldByThisInstance: true,
      status: 'live',
    };
  }

  async pause(matchId: string): Promise<{ status: 'paused' }> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    await prisma.match.update({
      where: { id: matchId },
      data: { status: 'paused' },
    });
    await this.stopMatch(matchId);
    await eventBus.publish(matchId, {
      type: 'match_status',
      matchId,
      status: 'paused',
    });
    return { status: 'paused' };
  }

  private async tryAcquireAndRun(matchId: string, intervalMs: number): Promise<boolean> {
    const lockId = hashStringToLockId(`krikbuzz-sim:${matchId}`);
    const client = createDedicatedPgClient();

    try {
      await client.connect();
      const res = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [lockId]
      );
      if (!res.rows[0]?.locked) {
        await client.end().catch(() => {});
        return false;
      }

      // If the dedicated DB connection drops, clean up timer so failover happens cleanly.
      client.on('error', (err) => {
        logger.warn('Simulator advisory-lock connection error; releasing loop', {
          matchId,
          error: err.message,
        });
        void this.stopMatch(matchId, true);
        if (!this.stopped) {
          this.ensureFailoverWatcher(matchId, intervalMs);
        }
      });

      const handle: ActiveSimulatorHandle = {
        matchId,
        lockClient: client,
        lockId,
        intervalMs,
        runningTick: false,
        timer: setInterval(() => {
          void this.runTick(matchId);
        }, intervalMs),
      };

      this.handles.set(matchId, handle);
      this.clearFailoverWatcher(matchId);
      logger.info('Acquired PostgreSQL advisory lock; simulator started', {
        matchId,
        lockId,
        intervalMs,
        instanceId: env.INSTANCE_ID,
      });

      // Kick off one delivery promptly after lock acquisition.
      void this.runTick(matchId);
      return true;
    } catch (err) {
      logger.error('Failed to acquire simulator advisory lock', {
        matchId,
        error: err instanceof Error ? err.message : String(err),
      });
      await client.end().catch(() => {});
      return false;
    }
  }

  private async runTick(matchId: string): Promise<void> {
    const handle = this.handles.get(matchId);
    if (!handle || handle.runningTick || this.stopped) return;

    handle.runningTick = true;
    try {
      const result = await simulateNextBall(matchId);
      if (!result) {
        // Match paused or missing; release lock until resumed.
        await this.stopMatch(matchId);
      }
    } catch (err) {
      logger.error('Simulator tick failed (will continue on next interval)', {
        matchId,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      handle.runningTick = false;
    }
  }

  private ensureFailoverWatcher(matchId: string, intervalMs: number): void {
    if (this.retryTimers.has(matchId) || this.stopped) return;
    const timer = setInterval(() => {
      if (this.stopped || this.handles.has(matchId)) {
        this.clearFailoverWatcher(matchId);
        return;
      }
      void this.tryAcquireAndRun(matchId, intervalMs);
    }, 5000);
    timer.unref?.();
    this.retryTimers.set(matchId, timer);
  }

  private clearFailoverWatcher(matchId: string): void {
    const existing = this.retryTimers.get(matchId);
    if (existing) {
      clearInterval(existing);
      this.retryTimers.delete(matchId);
    }
  }

  async stopMatch(matchId: string, skipUnlock = false): Promise<void> {
    this.clearFailoverWatcher(matchId);
    const handle = this.handles.get(matchId);
    if (!handle) return;
    this.handles.delete(matchId);
    clearInterval(handle.timer);
    if (!skipUnlock) {
      await handle.lockClient
        .query('SELECT pg_advisory_unlock($1)', [handle.lockId])
        .catch(() => {});
    }
    await handle.lockClient.end().catch(() => {});
    logger.info('Simulator stopped and lock released', { matchId, instanceId: env.INSTANCE_ID });
  }

  isRunningLocally(matchId: string): boolean {
    return this.handles.has(matchId);
  }

  getActiveMatchIds(): string[] {
    return Array.from(this.handles.keys());
  }

  async shutdownAll(): Promise<void> {
    this.stopped = true;
    for (const matchId of Array.from(this.retryTimers.keys())) {
      this.clearFailoverWatcher(matchId);
    }
    await Promise.all(Array.from(this.handles.keys()).map((id) => this.stopMatch(id)));
  }
}

export const simulatorManager = new SimulatorManager();
