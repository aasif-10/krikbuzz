import type { Ball, Match, MatchState } from '@prisma/client';
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatBallBadge,
  formatOvers,
  getCurrentOverNumber,
} from './cricket';

export interface SerializedBall {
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
  commentary_status: string;
  created_at: string;
}

export function serializeBall(ball: Ball): SerializedBall {
  return {
    seq: ball.seq,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    extra_type: ball.extraType,
    total_runs: ball.totalRuns,
    is_wicket: ball.isWicket,
    wicket_type: ball.wicketType,
    dismissed_player: ball.dismissedPlayer,
    is_legal: ball.isLegal,
    score_total: ball.scoreTotal,
    score_wickets: ball.scoreWickets,
    score_legal_balls: ball.scoreLegalBalls,
    overs: formatOvers(ball.scoreLegalBalls),
    run_rate: calculateRunRate(ball.scoreTotal, ball.scoreLegalBalls),
    badge: formatBallBadge({
      runs: ball.runs,
      extras: ball.extras,
      extraType: ball.extraType,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
    }),
    commentary: ball.commentary,
    commentary_status: ball.commentaryStatus,
    created_at: ball.createdAt.toISOString(),
  };
}

export function serializeMatchSummary(match: Match & { state: MatchState | null }) {
  const s = match.state;
  const runRate = s ? calculateRunRate(s.totalRuns, s.legalBalls) : 0;
  const requiredRunRate =
    s && s.innings === 2 && s.targetRuns !== null
      ? calculateRequiredRunRate(s.targetRuns, s.totalRuns, s.legalBalls, match.oversPerInnings)
      : null;

  return {
    id: match.id,
    title: match.title,
    team_a: match.teamA,
    team_b: match.teamB,
    venue: match.venue,
    format: match.format,
    overs_per_innings: match.oversPerInnings,
    status: match.status,
    state: s
      ? {
          cycle: s.cycle,
          last_seq: s.lastSeq,
          innings: s.innings,
          batting_team: s.battingTeam,
          bowling_team: s.bowlingTeam,
          total_runs: s.totalRuns,
          wickets: s.wickets,
          legal_balls: s.legalBalls,
          overs: formatOvers(s.legalBalls),
          current_over: getCurrentOverNumber(s.legalBalls),
          run_rate: runRate,
          required_run_rate: requiredRunRate,
          target_runs: s.targetRuns,
          extras_total: s.extrasTotal,
          wides: s.wides,
          no_balls: s.noBalls,
          byes: s.byes,
          leg_byes: s.legByes,
          striker: s.striker,
          non_striker: s.nonStriker,
          bowler: s.bowler,
          last_result_text: s.lastResultText,
          updated_at: s.updatedAt.toISOString(),
        }
      : null,
    created_at: match.createdAt.toISOString(),
    updated_at: match.updatedAt.toISOString(),
  };
}
