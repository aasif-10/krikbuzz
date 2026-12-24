import http from 'node:http';
import WebSocket from 'ws';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/db';
import { simulateNextBall } from '../../src/simulator/engine';
import { DEMO_TEAM_A, DEMO_TEAM_B } from '../../src/utils/cricket';
import { MatchWebSocketServer } from '../../src/websocket/server';

const CLIENT_COUNT = Number(process.env.LOAD_CLIENTS ?? 50);
const BALLS_TO_MEASURE = Number(process.env.LOAD_BALLS ?? 5);
const TARGET_WS_BASE = process.env.TARGET_WS_URL; // Optional: test against deployed server

async function runLoadTest(): Promise<void> {
  let server: http.Server | null = null;
  let wsServer: MatchWebSocketServer | null = null;
  let matchId = process.env.TARGET_MATCH_ID || 'demo';
  let baseUrl = TARGET_WS_BASE || '';

  if (!baseUrl) {
    // Ephemeral local test server backed by PostgreSQL
    await prisma.$queryRaw`SELECT 1`;
    matchId = `load-test-${Date.now()}`;
    await prisma.match.create({
      data: {
        id: matchId,
        title: `${DEMO_TEAM_A.name} vs ${DEMO_TEAM_B.name} (Load Test)`,
        teamA: DEMO_TEAM_A.name,
        teamB: DEMO_TEAM_B.name,
        oversPerInnings: 20,
        status: 'live',
      },
    });
    await prisma.matchState.create({
      data: {
        matchId,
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
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `ws://127.0.0.1:${port}/ws`;
  }

  const sockets: WebSocket[] = [];
  const receivedByClient: number[][] = Array.from({ length: CLIENT_COUNT }, () => []);
  const sendTimestamps = new Map<number, number>();
  const latenciesMs: number[] = [];

  try {
    console.log(`Connecting ${CLIENT_COUNT} simultaneous WebSocket clients to ${baseUrl}?matchId=${matchId}...`);

    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`${baseUrl}?matchId=${encodeURIComponent(matchId)}&since=0`);
          sockets.push(ws);
          ws.on('open', () => resolve());
          ws.on('error', reject);
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw)) as { type: string; seq?: number };
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
              receivedByClient[idx].push(msg.seq);
              const sentAt = sendTimestamps.get(msg.seq);
              if (sentAt !== undefined) {
                latenciesMs.push(performance.now() - sentAt);
              }
            }
          });
        });
      })
    );

    console.log(`All ${CLIENT_COUNT} clients connected. Measuring ${BALLS_TO_MEASURE} live deliveries...`);

    const expectedSeqs: number[] = [];
    for (let i = 1; i <= BALLS_TO_MEASURE; i++) {
      if (!TARGET_WS_BASE) {
        const t0 = performance.now();
        const res = await simulateNextBall(matchId);
        if (!res) throw new Error('simulateNextBall returned null');
        sendTimestamps.set(res.ball.seq, t0);
        expectedSeqs.push(res.ball.seq);
      }

      // Wait until all 50 clients received the ball (or timeout after 5s)
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const allDone = receivedByClient.every((arr) => arr.length >= i);
        if (allDone) break;
        await new Promise((r) => setTimeout(r, 15));
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    // Verify completeness & zero duplicates across all clients
    let missingCount = 0;
    let duplicateCount = 0;
    for (const seqs of receivedByClient) {
      const unique = new Set(seqs);
      duplicateCount += seqs.length - unique.size;
      for (const expected of expectedSeqs) {
        if (!unique.has(expected)) missingCount += 1;
      }
    }

    latenciesMs.sort((a, b) => a - b);
    const pct = (p: number) =>
      latenciesMs.length === 0
        ? 0
        : latenciesMs[Math.min(latenciesMs.length - 1, Math.floor(latenciesMs.length * p))];

    const stats = {
      clients: CLIENT_COUNT,
      ballsMeasured: BALLS_TO_MEASURE,
      totalDeliveriesReceived: latenciesMs.length,
      missingDeliveries: missingCount,
      duplicateDeliveries: duplicateCount,
      latencyMs: {
        min: Number((latenciesMs[0] ?? 0).toFixed(2)),
        p50: Number(pct(0.5).toFixed(2)),
        p95: Number(pct(0.95).toFixed(2)),
        p99: Number(pct(0.99).toFixed(2)),
        max: Number((latenciesMs[latenciesMs.length - 1] ?? 0).toFixed(2)),
      },
      under1000msTarget: (latenciesMs[latenciesMs.length - 1] ?? 0) < 1000,
    };

    console.log('LOAD_TEST_RESULTS:', JSON.stringify(stats, null, 2));
    if (missingCount > 0 || duplicateCount > 0 || !stats.under1000msTarget) {
      process.exitCode = 1;
    }
  } finally {
    for (const ws of sockets) {
      try {
        ws.close();
      } catch {
        ws.terminate();
      }
    }
    if (wsServer) await wsServer.close();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (!TARGET_WS_BASE && matchId.startsWith('load-test-')) {
      await prisma.match.deleteMany({ where: { id: matchId } }).catch(() => {});
      await prisma.$disconnect();
    }
  }
}

runLoadTest().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
