import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/db';
import { eventBus } from '../../src/services/eventBus';
import { simulateNextBall } from '../../src/simulator/engine';
import { DEMO_TEAM_A, DEMO_TEAM_B } from '../../src/utils/cricket';
import { MatchWebSocketServer } from '../../src/websocket/server';

const TEST_MATCH_ID = `test-ws-${Date.now()}`;

interface WsBallMsg {
  type: 'ball';
  seq: number;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  total_runs: number;
  is_wicket: boolean;
  is_legal: boolean;
}

function connectClient(port: number, matchId: string, since: number) {
  const url = `ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`;
  const ws = new WebSocket(url);
  const balls: WsBallMsg[] = [];
  const waiters: Array<() => void> = [];

  ws.on('message', (data) => {
    const parsed = JSON.parse(String(data)) as { type: string; seq?: number };
    if (parsed.type === 'ball') {
      balls.push(parsed as WsBallMsg);
      for (const wake of waiters.splice(0)) wake();
    }
  });

  const openPromise = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });

  const waitForBallCount = async (targetCount: number, timeoutMs = 5000): Promise<WsBallMsg[]> => {
    const deadline = Date.now() + timeoutMs;
    while (balls.length < targetCount) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for ${targetCount} balls (got ${balls.length})`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 100));
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return balls;
  };

  return { ws, balls, openPromise, waitForBallCount };
}

describe('WebSocket real-time delivery and replay tests (requires PostgreSQL)', () => {
  let server: http.Server;
  let wsServer: MatchWebSocketServer;
  let port = 0;

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
    await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: `${DEMO_TEAM_A.name} vs ${DEMO_TEAM_B.name} (WS Test)`,
        teamA: DEMO_TEAM_A.name,
        teamB: DEMO_TEAM_B.name,
        oversPerInnings: 20,
        status: 'live',
      },
    });
    await prisma.matchState.create({
      data: {
        matchId: TEST_MATCH_ID,
        cycle: 1,
        lastSeq: 0,
        innings: 1,
        battingTeam: DEMO_TEAM_A.name,
        bowlingTeam: DEMO_TEAM_B.name,
        striker: DEMO_TEAM_A.battingOrder[0],
        nonStriker: DEMO_TEAM_A.battingOrder[1],
        bowler: DEMO_TEAM_B.bowlingRotation[0],
        nextBatterIdx: 2,
        battingOrder: DEMO_TEAM_A.battingOrder,
        bowlingRotation: DEMO_TEAM_B.bowlingRotation,
      },
    });

    server = http.createServer(createApp());
    wsServer = new MatchWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterAll(async () => {
    await wsServer?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('replays history, fans out live balls to multiple clients, and avoids duplicates/skips on reconnect', async () => {
    // Seed 3 historical balls (seq 1, 2, 3)
    for (let i = 0; i < 3; i++) {
      await simulateNextBall(TEST_MATCH_ID);
    }

    // 1. Client A connects with since=0 and receives balls 1, 2, 3 in strict order
    const clientA = connectClient(port, TEST_MATCH_ID, 0);
    await clientA.openPromise;
    await clientA.waitForBallCount(3);
    expect(clientA.balls.map((b) => b.seq)).toEqual([1, 2, 3]);

    // Verify exact required top-level ball contract
    const sample = clientA.balls[0];
    expect(sample.type).toBe('ball');
    for (const field of [
      'seq',
      'innings',
      'over',
      'ball',
      'batter',
      'bowler',
      'runs',
      'extras',
      'total_runs',
      'is_wicket',
      'is_legal',
    ] as const) {
      expect(sample).toHaveProperty(field);
    }

    // 2. Client B also connects with since=0; both receive new live balls 4 & 5
    const clientB = connectClient(port, TEST_MATCH_ID, 0);
    await clientB.openPromise;
    await clientB.waitForBallCount(3);

    await simulateNextBall(TEST_MATCH_ID);
    await simulateNextBall(TEST_MATCH_ID);
    await Promise.all([clientA.waitForBallCount(5), clientB.waitForBallCount(5)]);

    expect(clientA.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(clientB.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);

    // 3. Disconnect Client A (last seen seq = 5), emit missed balls 6, 7, 8, 9
    const lastSeen = clientA.balls[clientA.balls.length - 1].seq;
    clientA.ws.close();
    await new Promise((r) => setTimeout(r, 80));

    for (let i = 0; i < 4; i++) {
      await simulateNextBall(TEST_MATCH_ID);
    }
    await clientB.waitForBallCount(9);
    expect(clientB.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    // 4. Reconnect Client A with since=5 WHILE concurrently generating live balls 10 & 11
    const clientAReconnected = connectClient(port, TEST_MATCH_ID, lastSeen);
    const raceWrites = Promise.all([
      simulateNextBall(TEST_MATCH_ID),
      simulateNextBall(TEST_MATCH_ID),
    ]);
    await Promise.all([clientAReconnected.openPromise, raceWrites]);
    await clientAReconnected.waitForBallCount(6); // Expect 6, 7, 8, 9, 10, 11

    // Wait briefly to confirm no duplicates arrive
    await new Promise((r) => setTimeout(r, 150));
    expect(clientAReconnected.balls.map((b) => b.seq)).toEqual([6, 7, 8, 9, 10, 11]);

    // 5. Duplicate event emitted on EventBus must be deduplicated cleanly
    await eventBus.publish(TEST_MATCH_ID, {
      ...clientAReconnected.balls[0],
      type: 'ball',
      seq: 9,
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(clientAReconnected.balls.map((b) => b.seq)).toEqual([6, 7, 8, 9, 10, 11]);

    clientAReconnected.ws.close();
    clientB.ws.close();
  });
});
