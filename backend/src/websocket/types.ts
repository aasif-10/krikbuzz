import type { SerializedBall } from '../utils/serialize';

export interface WsBallEvent extends SerializedBall {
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

export interface WsCommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string | null;
  commentary_status: 'generated' | 'failed' | 'unavailable';
  error?: string;
}

export interface WsChatEvent {
  type: 'chat';
  matchId: string;
  message: {
    id: string;
    userId: string;
    userName: string;
    userRole: string;
    text: string;
    createdAt: string;
  };
}

export interface WsLeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  adjacentPredictions: number;
  totalPredictions: number;
}

export interface WsLeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  completedInnings: number;
  completedOver: number;
  actualRuns: number;
  actualBucket: string;
  leaderboard: WsLeaderboardEntry[];
}

export interface WsInningsSummaryEvent {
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

export interface WsConnectedEvent {
  type: 'connected';
  matchId: string;
  replayFrom: number;
  serverTime: string;
}

export interface WsMatchStatusEvent {
  type: 'match_status';
  matchId: string;
  status: 'live' | 'paused' | 'completed';
}

export type WsServerEvent =
  | WsBallEvent
  | WsCommentaryEvent
  | WsChatEvent
  | WsLeaderboardEvent
  | WsInningsSummaryEvent
  | WsMatchStatusEvent
  | WsConnectedEvent;
