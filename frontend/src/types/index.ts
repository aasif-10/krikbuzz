export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface BallRecord {
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extra_type: string | null;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: string | null;
  dismissed_player: string | null;
  is_legal: boolean;
  score_total: number;
  score_wickets: number;
  score_legal_balls: number;
  overs: string;
  run_rate: number;
  badge: string;
  commentary: string | null;
  commentary_status: 'pending' | 'generated' | 'failed' | 'unavailable';
  created_at: string;
}

export interface MatchStateSnapshot {
  cycle: number;
  last_seq: number;
  innings: number;
  batting_team: string;
  bowling_team: string;
  total_runs: number;
  wickets: number;
  legal_balls: number;
  overs: string;
  current_over: number;
  run_rate: number;
  required_run_rate: number | null;
  target_runs: number | null;
  extras_total: number;
  wides: number;
  no_balls: number;
  byes: number;
  leg_byes: number;
  striker: string;
  non_striker: string;
  bowler: string;
  last_result_text: string | null;
  updated_at: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  venue: string;
  format: string;
  overs_per_innings: number;
  status: 'live' | 'paused' | 'completed';
  state: MatchStateSnapshot | null;
  created_at: string;
  updated_at: string;
}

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

export interface OverLockRecord {
  cycle: number;
  innings: number;
  over: number;
  locked_at: string;
  completed_at: string | null;
  actual_runs: number | null;
  actual_bucket: string | null;
}

export interface InningsSummaryRecord {
  id: string;
  cycle: number;
  innings: number;
  batting_team: string;
  bowling_team: string;
  total_runs: number;
  wickets: number;
  overs: string;
  extras_total: number;
  result_text: string | null;
  highlights: string[] | null;
  completed_at: string | null;
}

export interface MatchDetail extends MatchSummary {
  scorecard: {
    batters: BatterStats[];
    bowlers: BowlerStats[];
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    extras: {
      total: number;
      wides: number;
      noBalls: number;
      byes: number;
      legByes: number;
    };
  };
  recent_balls: BallRecord[];
  over_locks: OverLockRecord[];
  innings_summaries: InningsSummaryRecord[];
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionItem {
  id: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  created_at: string;
  score: {
    actual_runs: number;
    actual_bucket: PredictionBucket;
    points: number;
    scored_at: string;
  } | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  adjacentPredictions: number;
  totalPredictions: number;
}

export interface ChatMessageItem {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  text: string;
  createdAt: string;
}

export type WsConnectionStatus = 'connected' | 'reconnecting' | 'disconnected';

export interface WsBallMessage extends BallRecord {
  type: 'ball';
  batting_team?: string;
  bowling_team?: string;
  striker?: string;
  non_striker?: string;
  current_bowler?: string;
  target_runs?: number | null;
  required_run_rate?: number | null;
  extras_total?: number;
  wides?: number;
  no_balls?: number;
  byes?: number;
  leg_byes?: number;
  last_result_text?: string | null;
}

export interface WsCommentaryMessage {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string | null;
  commentary_status: 'generated' | 'failed' | 'unavailable';
  error?: string;
}

export interface WsChatMessage {
  type: 'chat';
  matchId: string;
  message: ChatMessageItem;
}

export interface WsLeaderboardMessage {
  type: 'leaderboard';
  matchId: string;
  completedInnings: number;
  completedOver: number;
  actualRuns: number;
  actualBucket: string;
  leaderboard: LeaderboardEntry[];
}

export interface WsInningsSummaryMessage {
  type: 'innings_summary';
  matchId: string;
  cycle: number;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  overs: string;
  resultText: string | null;
  highlights: string[] | null;
}

export interface WsMatchStatusMessage {
  type: 'match_status';
  matchId: string;
  status: 'live' | 'paused' | 'completed';
}

export type WsEvent =
  | WsBallMessage
  | WsCommentaryMessage
  | WsChatMessage
  | WsLeaderboardMessage
  | WsInningsSummaryMessage
  | WsMatchStatusMessage
  | { type: 'connected'; matchId: string; replayFrom: number; serverTime: string };
