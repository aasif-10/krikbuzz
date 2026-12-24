import { prisma } from '../config/db';
import { logger } from '../config/logger';
import {
  DEMO_TEAM_A,
  DEMO_TEAM_B,
  calculateRequiredRunRate,
  getCurrentOverNumber,
  getPredictionBucket,
  scorePrediction,
  type PredictionBucket,
} from '../utils/cricket';
import { serializeBall } from '../utils/serialize';
import { eventBus } from '../services/eventBus';
import { queryLeaderboardRows } from '../services/predictionService';
import { commentaryWorker } from '../workers/commentaryWorker';
import type { Ball } from '@prisma/client';

export interface GeneratedDelivery {
  runs: number;
  extras: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  totalRuns: number;
  isWicket: boolean;
  wicketType: 'caught' | 'bowled' | 'lbw' | 'run out' | null;
  isLegal: boolean;
}

/**
 * Generates a realistic cricket delivery outcome using weighted probabilities.
 * Pass a custom rng in unit tests for deterministic outcomes.
 */
export function generateRealisticDelivery(rng: () => number = Math.random): GeneratedDelivery {
  const roll = rng();

  // 4% wide (+1 extra, illegal)
  if (roll < 0.04) {
    return {
      runs: 0,
      extras: 1,
      extraType: 'wide',
      totalRuns: 1,
      isWicket: false,
      wicketType: null,
      isLegal: false,
    };
  }

  // 2% no-ball (+1 extra + random bat runs, illegal)
  if (roll < 0.06) {
    const nbRoll = rng();
    const batRuns = nbRoll < 0.35 ? 0 : nbRoll < 0.65 ? 1 : nbRoll < 0.8 ? 2 : nbRoll < 0.93 ? 4 : 6;
    return {
      runs: batRuns,
      extras: 1,
      extraType: 'noball',
      totalRuns: batRuns + 1,
      isWicket: false,
      wicketType: null,
      isLegal: false,
    };
  }

  // 2% bye / leg-bye (legal)
  if (roll < 0.08) {
    const extraType = rng() < 0.5 ? 'bye' : 'legbye';
    const extras = rng() < 0.75 ? 1 : 2;
    return {
      runs: 0,
      extras,
      extraType,
      totalRuns: extras,
      isWicket: false,
      wicketType: null,
      isLegal: true,
    };
  }

  // 5% wicket (legal)
  if (roll < 0.13) {
    const wtRoll = rng();
    const wicketType =
      wtRoll < 0.5 ? 'caught' : wtRoll < 0.75 ? 'bowled' : wtRoll < 0.9 ? 'lbw' : 'run out';
    return {
      runs: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      isWicket: true,
      wicketType,
      isLegal: true,
    };
  }

  // Remaining 87%: normal legal scoring / dot ball
  const runRoll = rng();
  let runs = 0;
  if (runRoll < 0.36) runs = 0;
  else if (runRoll < 0.71) runs = 1;
  else if (runRoll < 0.83) runs = 2;
  else if (runRoll < 0.84) runs = 3;
  else if (runRoll < 0.945) runs = 4;
  else runs = 6;

  return {
    runs,
    extras: 0,
    extraType: null,
    totalRuns: runs,
    isWicket: false,
    wicketType: null,
    isLegal: true,
  };
}

function pickNextBowler(rotation: string[], currentBowler: string): string {
  if (rotation.length === 0) return currentBowler;
  if (rotation.length === 1) return rotation[0];
  const idx = rotation.indexOf(currentBowler);
  for (let offset = 1; offset <= rotation.length; offset++) {
    const candidate = rotation[(idx + offset + rotation.length) % rotation.length];
    if (candidate !== currentBowler) {
      return candidate;
    }
  }
  return rotation[0];
}

export interface SimulateBallResult {
  ball: Ball;
  completedOverInfo: {
    innings: number;
    over: number;
    actualRuns: number;
    actualBucket: PredictionBucket;
    scoredCount: number;
  } | null;
  inningsSummaryId: string | null;
  cycle: number;
}

/**
 * Generates, validates, persists, and broadcasts a single delivery atomically.
 * Uses PostgreSQL row-level locking (SELECT ... FOR UPDATE on match_state)
 * plus UNIQUE(match_id, seq) to make sequence allocation strictly monotonic.
 */
export async function simulateNextBall(
  matchId: string,
  deliveryOverride?: GeneratedDelivery
): Promise<SimulateBallResult | null> {
  const txResult = await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match || match.status !== 'live') {
      return null;
    }

    const lockedRows = await tx.$queryRaw<
      Array<{
        match_id: string;
        cycle: number;
        last_seq: number;
        innings: number;
        batting_team: string;
        bowling_team: string;
        total_runs: number;
        wickets: number;
        legal_balls: number;
        extras_total: number;
        wides: number;
        no_balls: number;
        byes: number;
        leg_byes: number;
        target_runs: number | null;
        striker: string;
        non_striker: string;
        bowler: string;
        last_bowler: string | null;
        next_batter_idx: number;
        batting_order: string[];
        bowling_rotation: string[];
        last_result_text: string | null;
      }>
    >`SELECT * FROM match_state WHERE match_id = ${matchId} FOR UPDATE`;

    if (lockedRows.length === 0) {
      return null;
    }

    const state = lockedRows[0];
    const battingOrder = Array.isArray(state.batting_order)
      ? state.batting_order
      : DEMO_TEAM_A.battingOrder;
    const bowlingRotation = Array.isArray(state.bowling_rotation)
      ? state.bowling_rotation
      : DEMO_TEAM_B.bowlingRotation;

    const nextSeq = state.last_seq + 1;
    const currentOver = getCurrentOverNumber(state.legal_balls);
    const legalBallsInOverBefore = state.legal_balls % 6;

    // 1. Atomically lock predictions for this over the instant its first delivery begins.
    await tx.overLock.upsert({
      where: {
        matchId_cycle_innings_over: {
          matchId,
          cycle: state.cycle,
          innings: state.innings,
          over: currentOver,
        },
      },
      update: {},
      create: {
        matchId,
        cycle: state.cycle,
        innings: state.innings,
        over: currentOver,
      },
    });

    // 2. Generate realistic delivery outcome.
    const delivery = deliveryOverride ?? generateRealisticDelivery();
    const ballInOver = delivery.isLegal
      ? legalBallsInOverBefore + 1
      : Math.min(6, legalBallsInOverBefore + 1);

    const newTotalRuns = state.total_runs + delivery.totalRuns;
    const newWickets = state.wickets + (delivery.isWicket ? 1 : 0);
    const newLegalBalls = state.legal_balls + (delivery.isLegal ? 1 : 0);
    const newExtrasTotal = state.extras_total + delivery.extras;
    const newWides = state.wides + (delivery.extraType === 'wide' ? delivery.extras : 0);
    const newNoBalls = state.no_balls + (delivery.extraType === 'noball' ? delivery.extras : 0);
    const newByes = state.byes + (delivery.extraType === 'bye' ? delivery.extras : 0);
    const newLegByes = state.leg_byes + (delivery.extraType === 'legbye' ? delivery.extras : 0);

    // 3. Persist the delivery row in PostgreSQL.
    const createdBall = await tx.ball.create({
      data: {
        matchId,
        seq: nextSeq,
        cycle: state.cycle,
        innings: state.innings,
        over: currentOver,
        ball: ballInOver,
        batter: state.striker,
        bowler: state.bowler,
        runs: delivery.runs,
        extras: delivery.extras,
        extraType: delivery.extraType,
        totalRuns: delivery.totalRuns,
        isWicket: delivery.isWicket,
        wicketType: delivery.wicketType,
        dismissedPlayer: delivery.isWicket ? state.striker : null,
        isLegal: delivery.isLegal,
        scoreTotal: newTotalRuns,
        scoreWickets: newWickets,
        scoreLegalBalls: newLegalBalls,
        commentaryStatus: 'pending',
      },
    });

    // 4. Advance strike rotation, wickets, and end-of-over bowling change.
    let nextStriker = state.striker;
    let nextNonStriker = state.non_striker;
    let nextBowler = state.bowler;
    let nextLastBowler = state.last_bowler;
    let nextBatterIdx = state.next_batter_idx;

    if (delivery.isWicket) {
      if (newWickets < 10 && nextBatterIdx < battingOrder.length) {
        nextStriker = battingOrder[nextBatterIdx];
        nextBatterIdx += 1;
      }
    } else {
      // Strike rotates on odd runs from bat or bye/leg-bye
      const strikeRuns =
        delivery.extraType === 'bye' || delivery.extraType === 'legbye'
          ? delivery.extras
          : delivery.runs;
      if (strikeRuns % 2 === 1) {
        [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
      }
    }

    // 5. Over completion check & prediction scoring.
    const overCompleted = delivery.isLegal && newLegalBalls % 6 === 0;
    let completedOverInfo: SimulateBallResult['completedOverInfo'] = null;

    if (overCompleted) {
      // Swap strike at end of over
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
      nextLastBowler = state.bowler;
      nextBowler = pickNextBowler(bowlingRotation, state.bowler);

      const overAgg = await tx.ball.aggregate({
        where: {
          matchId,
          cycle: state.cycle,
          innings: state.innings,
          over: currentOver,
        },
        _sum: { totalRuns: true },
      });
      const actualRuns = overAgg._sum.totalRuns ?? 0;
      const actualBucket = getPredictionBucket(actualRuns);
      const now = new Date();

      await tx.overLock.update({
        where: {
          matchId_cycle_innings_over: {
            matchId,
            cycle: state.cycle,
            innings: state.innings,
            over: currentOver,
          },
        },
        data: {
          completedAt: now,
          actualRuns,
          actualBucket,
          scoredAt: now,
        },
      });

      const pendingPredictions = await tx.prediction.findMany({
        where: {
          matchId,
          cycle: state.cycle,
          innings: state.innings,
          over: currentOver,
          score: { is: null },
        },
      });

      if (pendingPredictions.length > 0) {
        await tx.predictionScore.createMany({
          data: pendingPredictions.map((p) => ({
            predictionId: p.id,
            matchId,
            userId: p.userId,
            cycle: p.cycle,
            innings: p.innings,
            over: p.over,
            predictedBucket: p.bucket,
            actualRuns,
            actualBucket,
            points: scorePrediction(p.bucket as PredictionBucket, actualBucket),
          })),
          skipDuplicates: true,
        });
      }

      completedOverInfo = {
        innings: state.innings,
        over: currentOver,
        actualRuns,
        actualBucket,
        scoredCount: pendingPredictions.length,
      };
    }

    // 6. Check innings / cycle completion.
    const maxBalls = match.oversPerInnings * 6;
    const chasedTarget =
      state.innings === 2 && state.target_runs !== null && newTotalRuns >= state.target_runs;
    const inningsEnded = newWickets >= 10 || newLegalBalls >= maxBalls || chasedTarget;
    let inningsSummaryId: string | null = null;
    let nextStateSnapshot = {
      cycle: state.cycle,
      innings: state.innings,
      battingTeam: state.batting_team,
      bowlingTeam: state.bowling_team,
      totalRuns: newTotalRuns,
      wickets: newWickets,
      legalBalls: newLegalBalls,
      extrasTotal: newExtrasTotal,
      wides: newWides,
      noBalls: newNoBalls,
      byes: newByes,
      legByes: newLegByes,
      targetRuns: state.target_runs,
      striker: nextStriker,
      nonStriker: nextNonStriker,
      bowler: nextBowler,
      lastResultText: state.last_result_text,
    };

    if (inningsEnded) {
      let resultText: string | null = null;
      if (state.innings === 2 && state.target_runs !== null) {
        if (chasedTarget) {
          const wicketsLeft = Math.max(1, 10 - newWickets);
          resultText = `${state.batting_team} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
        } else if (newTotalRuns === state.target_runs - 1) {
          resultText = 'Match tied!';
        } else {
          const runMargin = state.target_runs - 1 - newTotalRuns;
          resultText = `${state.bowling_team} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
        }
      }

      const summary = await tx.inningsSummary.upsert({
        where: {
          matchId_cycle_innings: {
            matchId,
            cycle: state.cycle,
            innings: state.innings,
          },
        },
        update: {
          totalRuns: newTotalRuns,
          wickets: newWickets,
          legalBalls: newLegalBalls,
          extrasTotal: newExtrasTotal,
          resultText,
          completedAt: new Date(),
        },
        create: {
          matchId,
          cycle: state.cycle,
          innings: state.innings,
          battingTeam: state.batting_team,
          bowlingTeam: state.bowling_team,
          totalRuns: newTotalRuns,
          wickets: newWickets,
          legalBalls: newLegalBalls,
          extrasTotal: newExtrasTotal,
          resultText,
          completedAt: new Date(),
        },
      });
      inningsSummaryId = summary.id;

      // Advance to innings 2 OR start next demo cycle WITHOUT resetting lastSeq!
      const isTeamABattingNext = state.innings === 2;
      const nextTeamBatting = isTeamABattingNext ? DEMO_TEAM_A : DEMO_TEAM_B;
      const nextTeamBowling = isTeamABattingNext ? DEMO_TEAM_B : DEMO_TEAM_A;
      const nextCycle = isTeamABattingNext ? state.cycle + 1 : state.cycle;
      const nextInnings = isTeamABattingNext ? 1 : 2;
      const nextTarget = isTeamABattingNext ? null : newTotalRuns + 1;

      await tx.matchState.update({
        where: { matchId },
        data: {
          cycle: nextCycle,
          lastSeq: nextSeq, // Strictly monotonic — NEVER reset!
          innings: nextInnings,
          battingTeam: nextTeamBatting.name,
          bowlingTeam: nextTeamBowling.name,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          extrasTotal: 0,
          wides: 0,
          noBalls: 0,
          byes: 0,
          legByes: 0,
          targetRuns: nextTarget,
          striker: nextTeamBatting.battingOrder[0],
          nonStriker: nextTeamBatting.battingOrder[1],
          bowler: nextTeamBowling.bowlingRotation[0],
          lastBowler: null,
          nextBatterIdx: 2,
          battingOrder: nextTeamBatting.battingOrder,
          bowlingRotation: nextTeamBowling.bowlingRotation,
          lastResultText: resultText ?? `${state.batting_team} posted ${newTotalRuns}/${newWickets}`,
        },
      });

      nextStateSnapshot = {
        ...nextStateSnapshot,
        lastResultText: resultText ?? `${state.batting_team} posted ${newTotalRuns}/${newWickets}`,
      };
    } else {
      await tx.matchState.update({
        where: { matchId },
        data: {
          lastSeq: nextSeq,
          totalRuns: newTotalRuns,
          wickets: newWickets,
          legalBalls: newLegalBalls,
          extrasTotal: newExtrasTotal,
          wides: newWides,
          noBalls: newNoBalls,
          byes: newByes,
          legByes: newLegByes,
          striker: nextStriker,
          nonStriker: nextNonStriker,
          bowler: nextBowler,
          lastBowler: nextLastBowler,
          nextBatterIdx,
        },
      });
    }

    return {
      ball: createdBall,
      completedOverInfo,
      inningsSummaryId,
      cycle: state.cycle,
      inningsEnded,
      oversPerInnings: match.oversPerInnings,
      snapshot: nextStateSnapshot,
    };
  });

  if (!txResult) return null;

  // Broadcast IMMEDIATELY after transaction commits — zero LLM blocking!
  const requiredRunRate =
    txResult.snapshot.innings === 2 && txResult.snapshot.targetRuns !== null
      ? calculateRequiredRunRate(
          txResult.snapshot.targetRuns,
          txResult.snapshot.totalRuns,
          txResult.snapshot.legalBalls,
          txResult.oversPerInnings
        )
      : null;

  await eventBus.publish(matchId, {
    type: 'ball',
    ...serializeBall(txResult.ball),
    batting_team: txResult.snapshot.battingTeam,
    bowling_team: txResult.snapshot.bowlingTeam,
    striker: txResult.snapshot.striker,
    non_striker: txResult.snapshot.nonStriker,
    current_bowler: txResult.snapshot.bowler,
    target_runs: txResult.snapshot.targetRuns,
    required_run_rate: requiredRunRate,
    extras_total: txResult.snapshot.extrasTotal,
    wides: txResult.snapshot.wides,
    no_balls: txResult.snapshot.noBalls,
    byes: txResult.snapshot.byes,
    leg_byes: txResult.snapshot.legByes,
    last_result_text: txResult.snapshot.lastResultText,
  });

  // Enqueue asynchronous AI ball commentary (fire-and-forget).
  commentaryWorker.enqueueBallCommentary({
    ballId: txResult.ball.id,
    matchId,
    seq: txResult.ball.seq,
    payload: {
      innings: txResult.ball.innings,
      over: txResult.ball.over,
      ball: txResult.ball.ball,
      batter: txResult.ball.batter,
      bowler: txResult.ball.bowler,
      runs: txResult.ball.runs,
      extras: txResult.ball.extras,
      extraType: txResult.ball.extraType,
      totalRuns: txResult.ball.totalRuns,
      isWicket: txResult.ball.isWicket,
      wicketType: txResult.ball.wicketType,
      dismissedPlayer: txResult.ball.dismissedPlayer,
      isLegal: txResult.ball.isLegal,
      scoreTotal: txResult.ball.scoreTotal,
      scoreWickets: txResult.ball.scoreWickets,
      scoreLegalBalls: txResult.ball.scoreLegalBalls,
    },
  });

  // If an over completed, broadcast updated leaderboard immediately.
  if (txResult.completedOverInfo) {
    try {
      const leaderboard = await queryLeaderboardRows(matchId);
      await eventBus.publish(matchId, {
        type: 'leaderboard',
        matchId,
        completedInnings: txResult.completedOverInfo.innings,
        completedOver: txResult.completedOverInfo.over,
        actualRuns: txResult.completedOverInfo.actualRuns,
        actualBucket: txResult.completedOverInfo.actualBucket,
        leaderboard,
      });
    } catch (err) {
      logger.error('Failed to broadcast updated leaderboard', {
        matchId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // If innings finished, enqueue async AI innings highlights (3 bullet points).
  if (txResult.inningsSummaryId) {
    commentaryWorker.enqueueInningsSummary(
      txResult.inningsSummaryId,
      matchId,
      txResult.cycle,
      txResult.ball.innings
    );
  }

  return {
    ball: txResult.ball,
    completedOverInfo: txResult.completedOverInfo,
    inningsSummaryId: txResult.inningsSummaryId,
    cycle: txResult.cycle,
  };
}
