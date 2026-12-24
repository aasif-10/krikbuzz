import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/db';
import { resetMemoryRateLimits } from '../../src/middleware/rateLimit';
import { setAiProvider, type AiProvider } from '../../src/services/ai/provider';
import { simulateNextBall } from '../../src/simulator/engine';
import { simulatorManager } from '../../src/simulator/manager';
import { DEMO_TEAM_A, DEMO_TEAM_B } from '../../src/utils/cricket';

const app = createApp();
const TEST_MATCH_ID = `test-api-${Date.now()}`;
const FAN_EMAIL = `fan-${Date.now()}@example.com`;
const FAN2_EMAIL = `fan2-${Date.now()}@example.com`;
const ADMIN_EMAIL = `admin-${Date.now()}@example.com`;

const createdUserIds: string[] = [];

function makeModerationMock(blockedPhrases: string[] = ['trash human']): AiProvider {
  return {
    name: 'mock-test',
    model: 'mock-v1',
    isConfigured: true,
    async complete(req) {
      if (req.jsonMode && req.systemPrompt.includes('moderation')) {
        const lower = req.userPrompt.toLowerCase();
        const flagged = blockedPhrases.some((p) => lower.includes(p));
        return {
          text: JSON.stringify({
            allowed: !flagged,
            reason: flagged ? 'Contains abusive language' : 'Approved',
          }),
          provider: 'mock-test',
          model: 'mock-v1',
        };
      }
      if (req.systemPrompt.includes('commentator')) {
        return {
          text: 'Solid stroke back past the bowler.',
          provider: 'mock-test',
          model: 'mock-v1',
        };
      }
      // Ask the Match: extract JSON facts from prompt and quote top scorer / score accurately
      return {
        text: 'Based on the match data provided, check the retrieved facts.',
        provider: 'mock-test',
        model: 'mock-v1',
      };
    },
  };
}

describe('API integration tests (requires running PostgreSQL)', () => {
  let fanToken = '';
  let fan2Token = '';
  let adminToken = '';

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;

    // Seed isolated test match
    await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: `${DEMO_TEAM_A.name} vs ${DEMO_TEAM_B.name} (API Test)`,
        teamA: DEMO_TEAM_A.name,
        teamB: DEMO_TEAM_B.name,
        oversPerInnings: 5,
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

    const hash = await bcrypt.hash('AdminPass123!', 10);
    const admin = await prisma.user.create({
      data: {
        email: ADMIN_EMAIL,
        passwordHash: hash,
        name: 'Test Admin',
        role: 'admin',
      },
    });
    createdUserIds.push(admin.id);

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: ADMIN_EMAIL, password: 'AdminPass123!' });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.token;
  });

  beforeEach(() => {
    resetMemoryRateLimits();
    setAiProvider(makeModerationMock());
  });

  afterAll(async () => {
    setAiProvider(null);
    await simulatorManager.stopMatch(TEST_MATCH_ID).catch(() => {});
    await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } }).catch(() => {});
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  });

  it('GET /api/health returns exact { status: "ok" } contract', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('signup assigns fan role even when caller attempts role escalation', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: FAN_EMAIL,
      password: 'password123',
      name: 'Fan One',
      role: 'admin', // Must be ignored!
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user.email).toBe(FAN_EMAIL);
    fanToken = res.body.token;
    createdUserIds.push(res.body.user.id);

    const res2 = await request(app).post('/api/auth/signup').send({
      email: FAN2_EMAIL,
      password: 'password123',
      name: 'Fan Two',
    });
    expect(res2.status).toBe(201);
    fan2Token = res2.body.token;
    createdUserIds.push(res2.body.user.id);
  });

  it('protects auth-required endpoints and enforces admin-only simulation', async () => {
    const unauthPred = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(unauthPred.status).toBe(401);

    const fanSim = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({});
    expect(fanSim.status).toBe(403);

    const adminSim1 = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });
    expect(adminSim1.status).toBe(200);

    // Re-set to live so subsequent tests can run deterministic balls
    await prisma.match.update({ where: { id: TEST_MATCH_ID }, data: { status: 'live' } });
  });

  it('submits predictions, rejects duplicates, locks on first ball, and scores on over end', async () => {
    // Fan 1 predicts 6-10 (exact match if over scores 8)
    const p1 = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(p1.status).toBe(201);

    // Duplicate prediction rejected with 409
    const dup = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(dup.status).toBe(409);

    // Fan 2 predicts 0-5 (adjacent if over scores 8 -> 3 pts)
    const p2 = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(p2.status).toBe(201);

    // First ball of over 1 scores 4 runs -> locks over 1 immediately!
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 4,
      extras: 0,
      extraType: null,
      totalRuns: 4,
      isWicket: false,
      wicketType: null,
      isLegal: true,
    });

    // Late prediction for over 1 must now be rejected with 409
    const late = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(late.status).toBe(409);

    // Finish over 1 with total = 4 + 0 + 1 + 1 + 2 + 0 = 8 runs (bucket "6-10")
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 0, extras: 1, extraType: 'wide', totalRuns: 1, isWicket: false, wicketType: null, isLegal: false,
    });
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, wicketType: null, isLegal: true,
    });
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null, isLegal: true,
    });
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 2, extras: 0, extraType: null, totalRuns: 2, isWicket: false, wicketType: null, isLegal: true,
    });
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'bowled', isLegal: true,
    });
    await simulateNextBall(TEST_MATCH_ID, {
      runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, wicketType: null, isLegal: true,
    });

    // Check balls API returns ALL 7 balls (including the wide) strictly ordered
    const ballsRes = await request(app).get(`/api/matches/${TEST_MATCH_ID}/balls?since=0`);
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls).toHaveLength(7);
    expect(ballsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const sinceRes = await request(app).get(`/api/matches/${TEST_MATCH_ID}/balls?since=4`);
    expect(sinceRes.status).toBe(200);
    expect(sinceRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([5, 6, 7]);

    // Check leaderboard reflects exact (10 pts) vs adjacent (3 pts)
    const lbRes = await request(app).get(`/api/matches/${TEST_MATCH_ID}/leaderboard`);
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toHaveLength(2);
    expect(lbRes.body.leaderboard[0].name).toBe('Fan One');
    expect(lbRes.body.leaderboard[0].totalPoints).toBe(10);
    expect(lbRes.body.leaderboard[1].name).toBe('Fan Two');
    expect(lbRes.body.leaderboard[1].totalPoints).toBe(3);
  });

  it('chat enforces AI moderation (422), persistence, and rate limiting (429)', async () => {
    // Rejected by LLM moderation -> HTTP 422 and NOT persisted
    const bad = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'You are a trash human' });
    expect(bad.status).toBe(422);

    // Allowed message -> HTTP 201 and persisted
    const ok = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'What a great boundary!' });
    expect(ok.status).toBe(201);

    const hist = await request(app).get(`/api/matches/${TEST_MATCH_ID}/chat`);
    expect(hist.status).toBe(200);
    expect(hist.body.messages).toHaveLength(1);
    expect(hist.body.messages[0].text).toBe('What a great boundary!');

    // Note: the rejected message above intentionally counts toward the anti-spam rate limit (slot 1/5).
    // Next 3 messages succeed (slots 3/5, 4/5, 5/5), and the 6th request within 10s gets HTTP 429.
    for (let i = 0; i < 3; i++) {
      const r = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Cheer ${i}` });
      expect(r.status).toBe(201);
    }
    const limited = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Sixth message' });
    expect(limited.status).toBe(429);
  });

  it('chat returns honest 503 when moderation LLM is unavailable', async () => {
    setAiProvider({
      name: 'down',
      model: 'down',
      isConfigured: false,
      async complete() {
        throw new Error('offline');
      },
    });
    const res = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ text: 'Hello everyone!' });
    expect(res.status).toBe(503);
  });

  it('Ask the Match uses PostgreSQL facts and refuses unsupported trivia', async () => {
    // Use unconfigured provider to verify deterministic DB template grounding directly
    setAiProvider({
      name: 'none',
      model: 'none',
      isConfigured: false,
      async complete() {
        throw new Error('disabled');
      },
    });

    const top = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/ask`)
      .send({ question: 'Who is the top scorer?' });
    expect(top.status).toBe(200);
    expect(top.body.answer).toContain(DEMO_TEAM_A.battingOrder[0]);
    expect(top.body.answer).toContain('5 runs off 3 balls');

    const score = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/ask`)
      .send({ question: 'What is the team total?' });
    expect(score.status).toBe(200);
    expect(score.body.answer).toContain('8/1');
    expect(score.body.answer).toContain('1.0');

    const unsupported = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/ask`)
      .send({ question: 'Who won the 2011 World Cup?' });
    expect(unsupported.status).toBe(200);
    expect(unsupported.body.answer).toBe("I can't answer that based on the available match data.");
  });
});
