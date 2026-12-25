import { getAiProvider, type AiProvider } from './provider';
import { formatOvers } from '../../utils/cricket';

export interface BallCommentaryInput {
  innings: number;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: string | null;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  isLegal: boolean;
  scoreTotal: number;
  scoreWickets: number;
  scoreLegalBalls: number;
}

export async function generateBallCommentary(
  ball: BallCommentaryInput,
  provider: AiProvider = getAiProvider()
): Promise<string> {
  const deliveryContext = {
    overLabel: `${ball.over - 1}.${ball.isLegal ? ball.ball : Math.max(0, ball.ball - 1)}`,
    batter: ball.batter,
    bowler: ball.bowler,
    batRuns: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRunsOnBall: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    isLegal: ball.isLegal,
    scoreAfterBall: `${ball.scoreTotal}/${ball.scoreWickets} (${formatOvers(
      ball.scoreLegalBalls
    )} ov)`,
  };

  const result = await provider.complete({
    systemPrompt:
      'You are a crisp, natural live cricket commentator. Write EXACTLY one short sentence (max 20 words) describing ONLY the provided delivery JSON. Avoid robotic phrases like "legal delivery", "no runs or extras", or "13.3rd ball". Never invent outside match facts. No quotes or hashtags.',
    userPrompt: `Describe this delivery: ${JSON.stringify(deliveryContext)}`,
    temperature: 0.6,
    maxTokens: 70,
  });

  // Ensure strictly one clean unquoted line
  return result.text.trim().replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
}

export async function generateInningsHighlights(
  summary: {
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    overs: string;
    topBatters: Array<{ name: string; runs: number; balls: number }>;
    topBowlers: Array<{ name: string; wickets: number; runs: number; overs: string }>;
    boundaries: { fours: number; sixes: number };
    extras: number;
  },
  provider: AiProvider = getAiProvider()
): Promise<string[]> {
  const result = await provider.complete({
    systemPrompt:
      'You summarize cricket innings in JSON. Return ONLY {"highlights":["...", "...", "..."]} with exactly 3 concise single-sentence highlights grounded strictly in the provided stats JSON. Do not invent numbers.',
    userPrompt: JSON.stringify(summary),
    temperature: 0.3,
    maxTokens: 200,
    jsonMode: true,
  });

  const parsed = JSON.parse(result.text) as { highlights?: unknown };
  if (!Array.isArray(parsed.highlights) || parsed.highlights.length === 0) {
    throw new Error('AI returned invalid highlights format');
  }
  return parsed.highlights
    .map((h) => String(h).trim())
    .filter(Boolean)
    .slice(0, 3);
}
