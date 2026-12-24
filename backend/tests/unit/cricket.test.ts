import { describe, expect, it } from 'vitest';
import type { Ball } from '@prisma/client';
import {
  calculateBowlerRuns,
  calculateEconomy,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  countsAsBallFaced,
  formatBallBadge,
  formatOvers,
  getCurrentOverNumber,
  getPredictionBucket,
  isBowlerWicket,
  scorePrediction,
} from '../../src/utils/cricket';
import { computeInningsScorecard } from '../../src/services/matchService';
import { generateRealisticDelivery } from '../../src/simulator/engine';

function makeBall(overrides: Partial<Ball>): Ball {
  return {
    id: overrides.id ?? `b-${overrides.seq ?? 1}`,
    matchId: 'demo',
    seq: overrides.seq ?? 1,
    cycle: 1,
    innings: 1,
    over: overrides.over ?? 1,
    ball: overrides.ball ?? 1,
    batter: overrides.batter ?? 'Aarav Sharma',
    bowler: overrides.bowler ?? 'Mohit Yadav',
    runs: overrides.runs ?? 0,
    extras: overrides.extras ?? 0,
    extraType: overrides.extraType ?? null,
    totalRuns: overrides.totalRuns ?? (overrides.runs ?? 0) + (overrides.extras ?? 0),
    isWicket: overrides.isWicket ?? false,
    wicketType: overrides.wicketType ?? null,
    dismissedPlayer: overrides.dismissedPlayer ?? null,
    isLegal: overrides.isLegal ?? true,
    scoreTotal: overrides.scoreTotal ?? 0,
    scoreWickets: overrides.scoreWickets ?? 0,
    scoreLegalBalls: overrides.scoreLegalBalls ?? 1,
    commentary: null,
    commentaryStatus: 'pending',
    commentaryAttempts: 0,
    commentaryError: null,
    createdAt: new Date(),
  };
}

describe('cricket scoring calculations', () => {
  it('formats legal deliveries into base-6 cricket overs', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(7)).toBe('1.1');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('computes run rate safely including zero legal balls', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(5, 0)).toBe(0); // e.g., wide on ball 1 before any legal delivery
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(10, 7)).toBe(8.57); // 10 / (7/6) = 8.5714...
    expect(calculateRequiredRunRate(180, 120, 90, 20)).toBe(12);
    expect(calculateRequiredRunRate(180, 185, 90, 20)).toBe(0);
  });

  it('computes strike rate and economy safely', () => {
    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateStrikeRate(30, 20)).toBe(150);
    expect(calculateEconomy(0, 0)).toBe(0);
    expect(calculateEconomy(15, 12)).toBe(7.5);
  });

  it('assigns prediction buckets and scores exact/adjacent/miss properly', () => {
    expect(getPredictionBucket(0)).toBe('0-5');
    expect(getPredictionBucket(5)).toBe('0-5');
    expect(getPredictionBucket(6)).toBe('6-10');
    expect(getPredictionBucket(10)).toBe('6-10');
    expect(getPredictionBucket(11)).toBe('11+');
    expect(getPredictionBucket(24)).toBe('11+');

    expect(scorePrediction('0-5', '0-5')).toBe(10);
    expect(scorePrediction('6-10', '6-10')).toBe(10);
    expect(scorePrediction('11+', '11+')).toBe(10);

    expect(scorePrediction('0-5', '6-10')).toBe(3);
    expect(scorePrediction('6-10', '0-5')).toBe(3);
    expect(scorePrediction('6-10', '11+')).toBe(3);
    expect(scorePrediction('11+', '6-10')).toBe(3);

    expect(scorePrediction('0-5', '11+')).toBe(0);
    expect(scorePrediction('11+', '0-5')).toBe(0);
  });

  it('computes 1-based current over number', () => {
    expect(getCurrentOverNumber(0)).toBe(1);
    expect(getCurrentOverNumber(5)).toBe(1);
    expect(getCurrentOverNumber(6)).toBe(2);
    expect(getCurrentOverNumber(11)).toBe(2);
    expect(getCurrentOverNumber(12)).toBe(3);
  });

  it('applies cricket extras and wicket attribution rules', () => {
    expect(countsAsBallFaced('wide')).toBe(false);
    expect(countsAsBallFaced('noball')).toBe(true);
    expect(countsAsBallFaced('bye')).toBe(true);
    expect(countsAsBallFaced(null)).toBe(true);

    expect(calculateBowlerRuns(0, 1, 'wide')).toBe(1);
    expect(calculateBowlerRuns(4, 1, 'noball')).toBe(5);
    expect(calculateBowlerRuns(0, 2, 'bye')).toBe(0);
    expect(calculateBowlerRuns(0, 1, 'legbye')).toBe(0);

    expect(isBowlerWicket(true, 'caught')).toBe(true);
    expect(isBowlerWicket(true, 'bowled')).toBe(true);
    expect(isBowlerWicket(true, 'run out')).toBe(false);
    expect(isBowlerWicket(false, null)).toBe(false);
  });

  it('formats ball badges cleanly', () => {
    expect(formatBallBadge({ runs: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false })).toBe('4');
    expect(formatBallBadge({ runs: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true })).toBe('W');
    expect(formatBallBadge({ runs: 0, extras: 1, extraType: 'wide', totalRuns: 1, isWicket: false })).toBe('Wd');
    expect(formatBallBadge({ runs: 4, extras: 1, extraType: 'noball', totalRuns: 5, isWicket: false })).toBe('4Nb');
    expect(formatBallBadge({ runs: 0, extras: 2, extraType: 'legbye', totalRuns: 2, isWicket: false })).toBe('2Lb');
  });

  it('aggregates innings scorecard accurately with extras, maidens, and run outs', () => {
    const balls: Ball[] = [
      // Over 1: wide, 4 off noball, dot, 1 bye, wicket (run out), 6, 0, 0 (6 legal balls total)
      makeBall({ seq: 1, over: 1, ball: 1, batter: 'Aarav', bowler: 'Mohit', runs: 0, extras: 1, extraType: 'wide', isLegal: false }),
      makeBall({ seq: 2, over: 1, ball: 1, batter: 'Aarav', bowler: 'Mohit', runs: 4, extras: 1, extraType: 'noball', isLegal: false }),
      makeBall({ seq: 3, over: 1, ball: 1, batter: 'Aarav', bowler: 'Mohit', runs: 0, isLegal: true }),
      makeBall({ seq: 4, over: 1, ball: 2, batter: 'Aarav', bowler: 'Mohit', runs: 0, extras: 1, extraType: 'bye', isLegal: true }),
      makeBall({ seq: 5, over: 1, ball: 3, batter: 'Rohan', bowler: 'Mohit', runs: 0, isWicket: true, wicketType: 'run out', dismissedPlayer: 'Rohan', isLegal: true }),
      makeBall({ seq: 6, over: 1, ball: 4, batter: 'Kabir', bowler: 'Mohit', runs: 6, isLegal: true }),
      makeBall({ seq: 7, over: 1, ball: 5, batter: 'Kabir', bowler: 'Mohit', runs: 0, isLegal: true }),
      makeBall({ seq: 8, over: 1, ball: 6, batter: 'Kabir', bowler: 'Mohit', runs: 0, isLegal: true }),
      // Over 2: maiden over by Deepak (6 legal dot balls)
      ...[1, 2, 3, 4, 5, 6].map((b) =>
        makeBall({ seq: 8 + b, over: 2, ball: b, batter: 'Aarav', bowler: 'Deepak', runs: 0, isLegal: true })
      ),
    ];

    const sc = computeInningsScorecard(balls);
    expect(sc.legalBalls).toBe(12);
    expect(sc.totalRuns).toBe(13); // 1(wd) + 5(nb+4) + 1(bye) + 6
    expect(sc.wickets).toBe(1);
    expect(sc.extras).toEqual({ total: 3, wides: 1, noBalls: 1, byes: 1, legByes: 0 });

    const aarav = sc.batters.find((b) => b.name === 'Aarav')!;
    expect(aarav.runs).toBe(4);
    expect(aarav.balls).toBe(9); // nb(1)+dot(1)+bye(1)+6 dots in over 2; wide NOT counted
    expect(aarav.fours).toBe(1);

    const mohit = sc.bowlers.find((b) => b.name === 'Mohit')!;
    expect(mohit.overs).toBe('1.0');
    expect(mohit.runs).toBe(12); // bye NOT charged to bowler
    expect(mohit.wickets).toBe(0); // run out NOT credited to bowler
    expect(mohit.wides).toBe(1);
    expect(mohit.noBalls).toBe(1);

    const deepak = sc.bowlers.find((b) => b.name === 'Deepak')!;
    expect(deepak.overs).toBe('1.0');
    expect(deepak.maidens).toBe(1);
    expect(deepak.economy).toBe(0);
  });

  it('generates valid delivery invariants across outcome branches', () => {
    const seqRng = (vals: number[]) => {
      let i = 0;
      return () => vals[i++ % vals.length];
    };

    const wide = generateRealisticDelivery(seqRng([0.01]));
    expect(wide.extraType).toBe('wide');
    expect(wide.isLegal).toBe(false);
    expect(wide.totalRuns).toBe(wide.runs + wide.extras);

    const noBall = generateRealisticDelivery(seqRng([0.05, 0.85]));
    expect(noBall.extraType).toBe('noball');
    expect(noBall.isLegal).toBe(false);
    expect(noBall.runs).toBe(4);
    expect(noBall.totalRuns).toBe(5);

    const bye = generateRealisticDelivery(seqRng([0.07, 0.2, 0.1]));
    expect(bye.extraType).toBe('bye');
    expect(bye.isLegal).toBe(true);
    expect(bye.extras).toBe(1);

    const wicket = generateRealisticDelivery(seqRng([0.1, 0.6]));
    expect(wicket.isWicket).toBe(true);
    expect(wicket.wicketType).toBe('bowled');
    expect(wicket.isLegal).toBe(true);
  });
});
