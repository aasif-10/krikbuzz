export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface TeamRoster {
  name: string;
  shortName: string;
  battingOrder: string[];
  bowlingRotation: string[];
}

export const DEMO_TEAM_A: TeamRoster = {
  name: 'Mumbai Mavericks',
  shortName: 'MMV',
  battingOrder: [
    'Aarav Sharma',
    'Rohan Verma',
    'Kabir Iyer',
    'Devansh Patel',
    'Siddharth Nair',
    'Vikramaditya Rao',
    'Arjun Kulkarni',
    'Ritesh Deshmukh',
    'Kunal Joshi',
    'Pranav Menon',
    'Harshvardhan Gill',
  ],
  bowlingRotation: [
    'Harshvardhan Gill',
    'Pranav Menon',
    'Kunal Joshi',
    'Ritesh Deshmukh',
    'Arjun Kulkarni',
    'Siddharth Nair',
  ],
};

export const DEMO_TEAM_B: TeamRoster = {
  name: 'Bengaluru Blazers',
  shortName: 'BBL',
  battingOrder: [
    'Vihaan Reddy',
    'Ananya Krishnan', // Wait: keep fictional neutral cricket XI names
    'Reyansh Kapoor',
    'Ishaan Malhotra',
    'Tanmay Chatterjee',
    'Nikhil Gowda',
    'Aditya Shetty',
    'Sameer Kulkarni',
    'Varun Bhat',
    'Deepak Pillai',
    'Mohit Yadav',
  ].map((n) => (n === 'Ananya Krishnan' ? 'Karthik Krishnan' : n)),
  bowlingRotation: [
    'Mohit Yadav',
    'Deepak Pillai',
    'Varun Bhat',
    'Sameer Kulkarni',
    'Aditya Shetty',
    'Nikhil Gowda',
  ],
};

/**
 * Converts a legal delivery count into standard cricket over notation (base-6 decimal).
 * 0 -> "0.0", 5 -> "0.5", 6 -> "1.0", 7 -> "1.1"
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Run rate = totalRuns / (legalBalls / 6). Returns 0 safely when legalBalls is 0.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((totalRuns / (legalBalls / 6)) * 100) / 100;
}

/**
 * Required run rate for the chasing team in innings 2.
 */
export function calculateRequiredRunRate(
  targetRuns: number,
  currentRuns: number,
  legalBallsBowled: number,
  oversPerInnings: number
): number {
  const runsNeeded = targetRuns - currentRuns;
  if (runsNeeded <= 0) return 0;
  const ballsRemaining = oversPerInnings * 6 - legalBallsBowled;
  if (ballsRemaining <= 0) return 0;
  return Math.round((runsNeeded / (ballsRemaining / 6)) * 100) / 100;
}

/**
 * Batter strike rate = (runs / ballsFaced) * 100.
 */
export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Math.round((runs / ballsFaced) * 10000) / 100;
}

/**
 * Bowler economy = runsConceded / (legalBalls / 6).
 */
export function calculateEconomy(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runsConceded / (legalBalls / 6)) * 100) / 100;
}

/**
 * Maps total runs scored in an over (including extras) to a prediction bucket.
 */
export function getPredictionBucket(runsInOver: number): PredictionBucket {
  if (runsInOver <= 5) return '0-5';
  if (runsInOver <= 10) return '6-10';
  return '11+';
}

/**
 * Awards 10 pts for exact bucket, 3 pts for adjacent bucket, 0 otherwise.
 */
export function scorePrediction(predicted: PredictionBucket, actual: PredictionBucket): number {
  const pIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const aIdx = PREDICTION_BUCKETS.indexOf(actual);
  if (pIdx === -1 || aIdx === -1) return 0;
  const distance = Math.abs(pIdx - aIdx);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

/**
 * Returns the 1-based over number for the *next* delivery to be bowled.
 * legalBalls = 0..5 -> over 1; legalBalls = 6..11 -> over 2.
 */
export function getCurrentOverNumber(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / 6) + 1;
}

/**
 * Deterministic 32-bit signed integer hash for PostgreSQL advisory lock keys.
 */
export function hashStringToLockId(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

/**
 * Formats a compact cricket badge for a delivery (used in UI and commentary).
 */
export function formatBallBadge(ball: {
  runs: number;
  extras: number;
  extraType?: string | null;
  totalRuns: number;
  isWicket: boolean;
}): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.extras > 1 ? `${ball.extras}Wd` : 'Wd';
  if (ball.extraType === 'noball') return ball.runs > 0 ? `${ball.runs}Nb` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.extras}B`;
  if (ball.extraType === 'legbye') return `${ball.extras}Lb`;
  return String(ball.runs);
}

/**
 * Checks if a batter faces (receives credit for a ball faced) on a delivery.
 * In cricket, wides do NOT count as a ball faced; no-balls, byes, leg-byes, and normal balls DO.
 */
export function countsAsBallFaced(extraType: string | null | undefined): boolean {
  return extraType !== 'wide';
}

/**
 * Checks if a bowler is credited with a wicket. Run outs are not credited to the bowler.
 */
export function isBowlerWicket(isWicket: boolean, wicketType: string | null | undefined): boolean {
  return isWicket && wicketType !== 'run out';
}

/**
 * Checks if runs are charged to the bowler (byes and leg-byes are NOT charged to the bowler).
 */
export function calculateBowlerRuns(
  runs: number,
  extras: number,
  extraType: string | null | undefined
): number {
  if (extraType === 'bye' || extraType === 'legbye') {
    return 0;
  }
  return runs + extras;
}
