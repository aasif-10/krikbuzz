import type { Ball } from '@prisma/client';
import { prisma } from '../config/db';
import {
  calculateBowlerRuns,
  calculateEconomy,
  calculateStrikeRate,
  countsAsBallFaced,
  formatOvers,
  isBowlerWicket,
} from '../utils/cricket';
import { NotFoundError } from '../utils/errors';
import { serializeBall, serializeMatchSummary } from '../utils/serialize';

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

/**
 * Pure aggregation of batting and bowling figures from an ordered list of
 * deliveries within a single innings. Shared by match detail API and Ask AI.
 */
export function computeInningsScorecard(balls: Ball[]): {
  batters: BatterStats[];
  bowlers: BowlerStats[];
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: { total: number; wides: number; noBalls: number; byes: number; legByes: number };
} {
  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const bowlerOverRuns = new Map<string, Map<number, { legal: number; conceded: number }>>();

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
      };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of balls) {
    totalRuns += ball.totalRuns;
    extras.total += ball.extras;
    if (ball.extraType === 'wide') extras.wides += ball.extras;
    if (ball.extraType === 'noball') extras.noBalls += ball.extras;
    if (ball.extraType === 'bye') extras.byes += ball.extras;
    if (ball.extraType === 'legbye') extras.legByes += ball.extras;
    if (ball.isLegal) legalBalls += 1;
    if (ball.isWicket) wickets += 1;

    const batter = ensureBatter(ball.batter);
    batter.runs += ball.runs;
    if (countsAsBallFaced(ball.extraType)) {
      batter.balls += 1;
    }
    if (ball.runs === 4 && ball.extraType !== 'bye' && ball.extraType !== 'legbye') {
      batter.fours += 1;
    }
    if (ball.runs === 6 && ball.extraType !== 'bye' && ball.extraType !== 'legbye') {
      batter.sixes += 1;
    }
    if (ball.isWicket) {
      const outName = ball.dismissedPlayer || ball.batter;
      const outBatter = ensureBatter(outName);
      outBatter.isOut = true;
      outBatter.dismissal =
        ball.wicketType === 'run out'
          ? 'run out'
          : `${ball.wicketType || 'out'} b ${ball.bowler}`;
    }

    const bowler = ensureBowler(ball.bowler);
    const bowlerConceded = calculateBowlerRuns(ball.runs, ball.extras, ball.extraType);
    bowler.runs += bowlerConceded;
    if (ball.isLegal) bowler.legalBalls += 1;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'noball') bowler.noBalls += 1;
    if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
      bowler.wickets += 1;
    }

    let overMap = bowlerOverRuns.get(ball.bowler);
    if (!overMap) {
      overMap = new Map();
      bowlerOverRuns.set(ball.bowler, overMap);
    }
    const overEntry = overMap.get(ball.over) ?? { legal: 0, conceded: 0 };
    if (ball.isLegal) overEntry.legal += 1;
    overEntry.conceded += bowlerConceded;
    overMap.set(ball.over, overEntry);
  }

  const batters = Array.from(batterMap.values()).map((b) => ({
    ...b,
    strikeRate: calculateStrikeRate(b.runs, b.balls),
  }));

  const bowlers = Array.from(bowlerMap.values()).map((bw) => {
    const overMap = bowlerOverRuns.get(bw.name);
    let maidens = 0;
    if (overMap) {
      for (const info of overMap.values()) {
        if (info.legal === 6 && info.conceded === 0) {
          maidens += 1;
        }
      }
    }
    return {
      ...bw,
      overs: formatOvers(bw.legalBalls),
      maidens,
      economy: calculateEconomy(bw.runs, bw.legalBalls),
    };
  });

  return { batters, bowlers, totalRuns, wickets, legalBalls, extras };
}

export async function listMatches() {
  const matches = await prisma.match.findMany({
    include: { state: true },
    orderBy: { createdAt: 'asc' },
  });
  return matches.map(serializeMatchSummary);
}

export async function getMatchDetails(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { state: true },
  });
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const currentCycle = match.state?.cycle ?? 1;
  const currentInnings = match.state?.innings ?? 1;

  const [currentInningsBalls, recentBallsDesc, lockedOvers, inningsSummaries] = await Promise.all([
    prisma.ball.findMany({
      where: {
        matchId,
        cycle: currentCycle,
        innings: currentInnings,
      },
      orderBy: { seq: 'asc' },
    }),
    prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'desc' },
      take: 30,
    }),
    prisma.overLock.findMany({
      where: {
        matchId,
        cycle: currentCycle,
      },
      orderBy: [{ innings: 'asc' }, { over: 'asc' }],
    }),
    prisma.inningsSummary.findMany({
      where: { matchId },
      orderBy: { completedAt: 'desc' },
      take: 6,
    }),
  ]);

  const scorecard = computeInningsScorecard(currentInningsBalls);

  return {
    ...serializeMatchSummary(match),
    scorecard,
    recent_balls: recentBallsDesc.reverse().map(serializeBall),
    over_locks: lockedOvers.map((ol) => ({
      cycle: ol.cycle,
      innings: ol.innings,
      over: ol.over,
      locked_at: ol.lockedAt.toISOString(),
      completed_at: ol.completedAt?.toISOString() ?? null,
      actual_runs: ol.actualRuns,
      actual_bucket: ol.actualBucket,
    })),
    innings_summaries: inningsSummaries.map((s) => ({
      id: s.id,
      cycle: s.cycle,
      innings: s.innings,
      batting_team: s.battingTeam,
      bowling_team: s.bowlingTeam,
      total_runs: s.totalRuns,
      wickets: s.wickets,
      overs: formatOvers(s.legalBalls),
      extras_total: s.extrasTotal,
      result_text: s.resultText,
      highlights: (s.highlights as string[] | null) ?? null,
      completed_at: s.completedAt?.toISOString() ?? null,
    })),
  };
}

export async function getBallsSince(matchId: string, since: number) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    orderBy: { seq: 'asc' },
  });

  return balls.map(serializeBall);
}
