import bcrypt from 'bcryptjs';
import { prisma } from '../config/db';
import { env } from '../config/env';
import { DEMO_TEAM_A, DEMO_TEAM_B } from '../utils/cricket';

export async function ensureSeedData(): Promise<void> {
  // 1. Seed admin account from environment variables
  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
  await prisma.user.upsert({
    where: { email: env.ADMIN_EMAIL.toLowerCase() },
    update: {
      role: 'admin',
      name: env.ADMIN_NAME,
    },
    create: {
      email: env.ADMIN_EMAIL.toLowerCase(),
      passwordHash,
      name: env.ADMIN_NAME,
      role: 'admin',
    },
  });

  // 2. Seed continuous demo match + initial match_state
  await prisma.match.upsert({
    where: { id: env.DEMO_MATCH_ID },
    update: {
      oversPerInnings: env.OVERS_PER_INNINGS,
    },
    create: {
      id: env.DEMO_MATCH_ID,
      title: `${DEMO_TEAM_A.name} vs ${DEMO_TEAM_B.name}`,
      teamA: DEMO_TEAM_A.name,
      teamB: DEMO_TEAM_B.name,
      venue: 'Krikbuzz Floodlight Arena',
      format: 'T20',
      oversPerInnings: env.OVERS_PER_INNINGS,
      status: 'live',
    },
  });

  await prisma.matchState.upsert({
    where: { matchId: env.DEMO_MATCH_ID },
    update: {},
    create: {
      matchId: env.DEMO_MATCH_ID,
      cycle: 1,
      lastSeq: 0,
      innings: 1,
      battingTeam: DEMO_TEAM_A.name,
      bowlingTeam: DEMO_TEAM_B.name,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      extrasTotal: 0,
      wides: 0,
      noBalls: 0,
      byes: 0,
      legByes: 0,
      targetRuns: null,
      striker: DEMO_TEAM_A.battingOrder[0],
      nonStriker: DEMO_TEAM_A.battingOrder[1],
      bowler: DEMO_TEAM_B.bowlingRotation[0],
      lastBowler: null,
      nextBatterIdx: 2,
      battingOrder: DEMO_TEAM_A.battingOrder,
      bowlingRotation: DEMO_TEAM_B.bowlingRotation,
      lastResultText: null,
    },
  });
}
