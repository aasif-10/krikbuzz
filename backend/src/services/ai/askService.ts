import { prisma } from '../../config/db';
import { logger } from '../../config/logger';
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatBallBadge,
  formatOvers,
} from '../../utils/cricket';
import { NotFoundError } from '../../utils/errors';
import { computeInningsScorecard } from '../matchService';
import { getAiProvider, type AiProvider } from './provider';

export const ASK_REFUSAL = "I can't answer that based on the available match data.";

export type AskIntent =
  | 'top_scorer'
  | 'bowler_stats'
  | 'player_stats'
  | 'team_total'
  | 'wickets'
  | 'overs'
  | 'run_rate'
  | 'extras'
  | 'recent_deliveries'
  | 'current_players'
  | 'boundaries'
  | 'innings_summary'
  | 'unsupported';

// Keywords that signal out-of-scope trivia/predictions/external cricket knowledge.
const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(world cup|ipl|ashes|icc|test match|odi championship|career average|career runs|history|weather|stadium capacity|ticket|salary|coach|umpire|net worth|birthday|age of|who will win|predict who|tomorrow)\b/i,
  /\b(kohli|rohit|dhoni|tendulkar|bumrah|smith|root|williamson|stokes|babar|warner|cummins)\b/i,
  /\b(19\d\d|20[01]\d|202[0-5])\b/i,
];

export function classifyAskIntent(question: string, knownPlayers: string[]): {
  intent: AskIntent;
  matchedPlayer?: string;
  requestedCount?: number;
} {
  const q = question.trim().toLowerCase();
  if (!q) return { intent: 'unsupported' };

  for (const pattern of OUT_OF_SCOPE_PATTERNS) {
    if (pattern.test(q)) {
      return { intent: 'unsupported' };
    }
  }

  // Check if a specific player name (full name or unique last name >= 4 chars) is mentioned
  for (const player of knownPlayers) {
    const lower = player.toLowerCase();
    if (q.includes(lower)) {
      return { intent: 'player_stats', matchedPlayer: player };
    }
  }
  const surnameCounts = new Map<string, string[]>();
  for (const player of knownPlayers) {
    const parts = player.toLowerCase().split(/\s+/);
    const last = parts[parts.length - 1];
    if (last && last.length >= 4) {
      surnameCounts.set(last, [...(surnameCounts.get(last) ?? []), player]);
    }
  }
  for (const [surname, matches] of surnameCounts.entries()) {
    if (matches.length === 1 && new RegExp(`\\b${surname}\\b`, 'i').test(q)) {
      return { intent: 'player_stats', matchedPlayer: matches[0] };
    }
  }

  if (/\b(top\s*scor\w*|highest\s*scor\w*|most\s*runs|leading\s*(run|bat)\w*|best\s*bat\w*|orange\s*cap)\b/i.test(q)) {
    return { intent: 'top_scorer' };
  }
  if (/\b(most\s*wicket\w*|top\s*wicket\w*|best\s*bowl\w*|bowling\s*(figure|stat)\w*|purple\s*cap|leading\s*wicket\w*|who\s*took\s*(the\s*)?most\s*wicket\w*)\b/i.test(q)) {
    return { intent: 'bowler_stats' };
  }
  if (/\b(recent|last|latest|previous)\s*(few|\d+)?\s*(ball|deliver)\w*/i.test(q) || /\blast\s*over\b/i.test(q)) {
    const numMatch = q.match(/\blast\s+(\d+)\s*(ball|deliver)\w*/i);
    const count = numMatch ? Math.min(12, Math.max(1, Number.parseInt(numMatch[1], 10))) : 5;
    return { intent: 'recent_deliveries', requestedCount: count };
  }
  if (/\b(run\s*rate|crr|rrr|required\s*(run\s*)?rate|scoring\s*rate)\b/i.test(q)) {
    return { intent: 'run_rate' };
  }
  if (/\b(extra\w*|wide\w*|no[\s-]*ball\w*|bye\w*|leg[\s-]*bye\w*)\b/i.test(q)) {
    return { intent: 'extras' };
  }
  if (/\b(four\w*|six(?:es)?|boundar\w*)\b/i.test(q)) {
    return { intent: 'boundaries' };
  }
  if (/\b(striker|non[\s-]*striker|who\s*is\s*bat\w*|who\s*is\s*bowl\w*|current\s*(bat|bowl|player)\w*|at\s*the\s*crease)\b/i.test(q)) {
    return { intent: 'current_players' };
  }
  if (/\b(how\s*many\s*wicket\w*|wickets?\s*(fallen|lost|down)|total\s*wickets?|fall\s*of\s*wicket\w*)\b/i.test(q)) {
    return { intent: 'wickets' };
  }
  if (/\b(how\s*many\s*over\w*|what\s*over|current\s*over|overs?\s*(bowled|played|remaining|left))\b/i.test(q)) {
    return { intent: 'overs' };
  }
  if (/\b(summary|previous\s*innings|first\s*innings|target|result|who\s*won\s*last)\b/i.test(q)) {
    return { intent: 'innings_summary' };
  }
  if (/\b(score|total|runs\s*scored|team\s*total|standing|status|match\s*state)\b/i.test(q)) {
    return { intent: 'team_total' };
  }

  return { intent: 'unsupported' };
}

/**
 * Extracts all numeric literals (including decimals and over notation like "5.2")
 * from a text string to verify every numerical claim against database facts.
 */
export function extractNumbers(text: string): string[] {
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g);
  return matches ?? [];
}

/**
 * Validates that every number mentioned in an LLM-generated answer appears in
 * the serialized ground-truth facts object (comparing numerically as well as verbatim).
 */
export function isNumericallyGrounded(answer: string, facts: unknown): boolean {
  const factNums = extractNumbers(JSON.stringify(facts));
  const allowedStrings = new Set(factNums);
  const allowedValues = new Set(factNums.map((n) => Number(n)));

  const answerNums = extractNumbers(answer);
  for (const raw of answerNums) {
    if (allowedStrings.has(raw)) continue;
    const val = Number(raw);
    if (!Number.isNaN(val) && allowedValues.has(val)) continue;
    return false;
  }
  return true;
}

export async function askTheMatch(
  matchId: string,
  question: string,
  provider: AiProvider = getAiProvider()
): Promise<{ answer: string; intent: AskIntent; grounded: boolean; provider: string }> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { state: true },
  });
  if (!match || !match.state) {
    throw new NotFoundError(`Match '${matchId}' not found`);
  }

  const state = match.state;
  const currentCycleBalls = await prisma.ball.findMany({
    where: {
      matchId,
      cycle: state.cycle,
      innings: state.innings,
    },
    orderBy: { seq: 'asc' },
  });

  const battingOrder = Array.isArray(state.battingOrder) ? (state.battingOrder as string[]) : [];
  const bowlingRotation = Array.isArray(state.bowlingRotation)
    ? (state.bowlingRotation as string[])
    : [];
  const knownPlayers = Array.from(
    new Set([
      ...battingOrder,
      ...bowlingRotation,
      ...currentCycleBalls.map((b) => b.batter),
      ...currentCycleBalls.map((b) => b.bowler),
    ])
  );

  const { intent, matchedPlayer, requestedCount } = classifyAskIntent(question, knownPlayers);

  if (intent === 'unsupported') {
    return { answer: ASK_REFUSAL, intent, grounded: true, provider: 'guardrail' };
  }

  const scorecard = computeInningsScorecard(currentCycleBalls);
  const overs = formatOvers(state.legalBalls);
  const runRate = calculateRunRate(state.totalRuns, state.legalBalls);
  const requiredRunRate =
    state.innings === 2 && state.targetRuns !== null
      ? calculateRequiredRunRate(state.targetRuns, state.totalRuns, state.legalBalls, match.oversPerInnings)
      : null;

  let facts: Record<string, unknown> | null = null;
  let fallbackAnswer = ASK_REFUSAL;

  switch (intent) {
    case 'top_scorer': {
      const sorted = [...scorecard.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
      const top = sorted[0];
      if (!top || currentCycleBalls.length === 0) {
        return { answer: ASK_REFUSAL, intent, grounded: true, provider: 'guardrail' };
      }
      facts = {
        battingTeam: state.battingTeam,
        innings: state.innings,
        topScorer: {
          name: top.name,
          runs: top.runs,
          balls: top.balls,
          fours: top.fours,
          sixes: top.sixes,
          strikeRate: top.strikeRate,
          isOut: top.isOut,
        },
        otherLeaders: sorted.slice(1, 3).map((b) => ({ name: b.name, runs: b.runs, balls: b.balls })),
      };
      fallbackAnswer = `${top.name} is the top scorer for ${state.battingTeam} with ${top.runs} runs off ${top.balls} balls (${top.fours} four${top.fours === 1 ? '' : 's'}, ${top.sixes} six${top.sixes === 1 ? '' : 'es'}, SR ${top.strikeRate}).`;
      break;
    }

    case 'bowler_stats': {
      const sorted = [...scorecard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
      const top = sorted[0];
      if (!top || currentCycleBalls.length === 0) {
        return { answer: ASK_REFUSAL, intent, grounded: true, provider: 'guardrail' };
      }
      facts = {
        bowlingTeam: state.bowlingTeam,
        innings: state.innings,
        leadingBowler: {
          name: top.name,
          wickets: top.wickets,
          runs: top.runs,
          overs: top.overs,
          economy: top.economy,
        },
        bowlers: sorted.slice(0, 4).map((b) => ({
          name: b.name,
          wickets: b.wickets,
          runs: b.runs,
          overs: b.overs,
          economy: b.economy,
        })),
      };
      fallbackAnswer = `${top.name} leads the bowling for ${state.bowlingTeam} with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs (economy ${top.economy}).`;
      break;
    }

    case 'player_stats': {
      const batter = scorecard.batters.find((b) => b.name === matchedPlayer);
      const bowler = scorecard.bowlers.find((b) => b.name === matchedPlayer);
      if (!batter && !bowler) {
        return { answer: ASK_REFUSAL, intent, grounded: true, provider: 'guardrail' };
      }
      facts = {
        player: matchedPlayer,
        innings: state.innings,
        batting: batter ?? null,
        bowling: bowler ?? null,
      };
      if (batter && bowler) {
        fallbackAnswer = `${matchedPlayer} has scored ${batter.runs} runs off ${batter.balls} balls (SR ${batter.strikeRate}) and taken ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} for ${bowler.runs} runs in ${bowler.overs} overs.`;
      } else if (batter) {
        fallbackAnswer = `${matchedPlayer} has scored ${batter.runs} runs off ${batter.balls} balls (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate})${batter.isOut ? `, out (${batter.dismissal})` : ', not out'}.`;
      } else if (bowler) {
        fallbackAnswer = `${matchedPlayer} has bowled ${bowler.overs} overs, taking ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} for ${bowler.runs} runs (economy ${bowler.economy}).`;
      }
      break;
    }

    case 'team_total': {
      facts = {
        battingTeam: state.battingTeam,
        bowlingTeam: state.bowlingTeam,
        innings: state.innings,
        totalRuns: state.totalRuns,
        wickets: state.wickets,
        overs,
        runRate,
        targetRuns: state.targetRuns,
        requiredRunRate,
      };
      fallbackAnswer = `${state.battingTeam} are ${state.totalRuns}/${state.wickets} in ${overs} overs against ${state.bowlingTeam} (run rate ${runRate})${
        state.targetRuns !== null ? `, chasing a target of ${state.targetRuns}` : ''
      }.`;
      break;
    }

    case 'wickets': {
      const fallOfWickets = currentCycleBalls
        .filter((b) => b.isWicket)
        .map((b) => ({
          player: b.dismissedPlayer || b.batter,
          bowler: b.bowler,
          wicketType: b.wicketType,
          scoreAtFall: `${b.scoreTotal}/${b.scoreWickets}`,
          over: formatOvers(b.scoreLegalBalls),
        }));
      facts = {
        battingTeam: state.battingTeam,
        wickets: state.wickets,
        totalRuns: state.totalRuns,
        overs,
        fallOfWickets,
      };
      fallbackAnswer =
        state.wickets === 0
          ? `${state.battingTeam} have not lost any wickets yet (${state.totalRuns}/0 in ${overs} overs).`
          : `${state.battingTeam} have lost ${state.wickets} wicket${state.wickets === 1 ? '' : 's'} so far (${state.totalRuns}/${state.wickets} in ${overs} overs). Latest wicket: ${
              fallOfWickets[fallOfWickets.length - 1]?.player ?? 'unknown'
            }.`;
      break;
    }

    case 'overs': {
      const totalOvers = match.oversPerInnings;
      const ballsRemaining = Math.max(0, totalOvers * 6 - state.legalBalls);
      const oversRemaining = formatOvers(ballsRemaining);
      facts = {
        battingTeam: state.battingTeam,
        innings: state.innings,
        oversBowled: overs,
        legalBalls: state.legalBalls,
        totalOvers,
        oversRemaining,
      };
      fallbackAnswer = `${state.battingTeam} have completed ${overs} overs (${state.legalBalls} legal balls) out of ${totalOvers} overs, with ${oversRemaining} overs remaining.`;
      break;
    }

    case 'run_rate': {
      facts = {
        battingTeam: state.battingTeam,
        totalRuns: state.totalRuns,
        wickets: state.wickets,
        overs,
        runRate,
        targetRuns: state.targetRuns,
        requiredRunRate,
      };
      fallbackAnswer = `${state.battingTeam}'s current run rate is ${runRate} (${state.totalRuns}/${state.wickets} in ${overs} overs)${
        requiredRunRate !== null ? `, and the required run rate is ${requiredRunRate}` : ''
      }.`;
      break;
    }

    case 'extras': {
      facts = {
        battingTeam: state.battingTeam,
        innings: state.innings,
        extrasTotal: state.extrasTotal,
        wides: state.wides,
        noBalls: state.noBalls,
        byes: state.byes,
        legByes: state.legByes,
      };
      fallbackAnswer = `There have been ${state.extrasTotal} extras this innings: ${state.wides} wides, ${state.noBalls} no-balls, ${state.byes} byes, and ${state.legByes} leg-byes.`;
      break;
    }

    case 'boundaries': {
      const fours = currentCycleBalls.filter(
        (b) => b.runs === 4 && b.extraType !== 'bye' && b.extraType !== 'legbye'
      ).length;
      const sixes = currentCycleBalls.filter(
        (b) => b.runs === 6 && b.extraType !== 'bye' && b.extraType !== 'legbye'
      ).length;
      const totalBoundaries = fours + sixes;
      facts = {
        battingTeam: state.battingTeam,
        innings: state.innings,
        fours,
        sixes,
        totalBoundaries,
      };
      fallbackAnswer = `${state.battingTeam} have hit ${totalBoundaries} boundaries this innings: ${fours} fours and ${sixes} sixes.`;
      break;
    }

    case 'current_players': {
      const strikerStats = scorecard.batters.find((b) => b.name === state.striker);
      const nonStrikerStats = scorecard.batters.find((b) => b.name === state.nonStriker);
      const bowlerStats = scorecard.bowlers.find((b) => b.name === state.bowler);
      facts = {
        battingTeam: state.battingTeam,
        bowlingTeam: state.bowlingTeam,
        striker: {
          name: state.striker,
          runs: strikerStats?.runs ?? 0,
          balls: strikerStats?.balls ?? 0,
        },
        nonStriker: {
          name: state.nonStriker,
          runs: nonStrikerStats?.runs ?? 0,
          balls: nonStrikerStats?.balls ?? 0,
        },
        bowler: {
          name: state.bowler,
          wickets: bowlerStats?.wickets ?? 0,
          runs: bowlerStats?.runs ?? 0,
          overs: bowlerStats?.overs ?? '0.0',
        },
      };
      fallbackAnswer = `${state.striker} (${strikerStats?.runs ?? 0} off ${strikerStats?.balls ?? 0}) and ${state.nonStriker} (${nonStrikerStats?.runs ?? 0} off ${nonStrikerStats?.balls ?? 0}) are batting, with ${state.bowler} (${bowlerStats?.wickets ?? 0}/${bowlerStats?.runs ?? 0} in ${bowlerStats?.overs ?? '0.0'}) bowling.`;
      break;
    }

    case 'recent_deliveries': {
      const count = requestedCount ?? 5;
      const recent = currentCycleBalls.slice(-count);
      if (recent.length === 0) {
        return { answer: ASK_REFUSAL, intent, grounded: true, provider: 'guardrail' };
      }
      const formatted = recent.map((b) => ({
        seq: b.seq,
        over: `${b.over - 1}.${b.ball}`,
        batter: b.batter,
        bowler: b.bowler,
        badge: formatBallBadge({
          runs: b.runs,
          extras: b.extras,
          extraType: b.extraType,
          totalRuns: b.totalRuns,
          isWicket: b.isWicket,
        }),
        totalRuns: b.totalRuns,
      }));
      facts = {
        count: formatted.length,
        deliveries: formatted,
      };
      fallbackAnswer = `Last ${formatted.length} deliveries: ${formatted
        .map((d) => `${d.over} (${d.batter}: ${d.badge})`)
        .join(', ')}.`;
      break;
    }

    case 'innings_summary': {
      const summaries = await prisma.inningsSummary.findMany({
        where: { matchId },
        orderBy: { completedAt: 'desc' },
        take: 2,
      });
      if (summaries.length === 0 && state.targetRuns === null) {
        return { answer: ASK_REFUSAL, intent, grounded: true, provider: 'guardrail' };
      }
      const latest = summaries[0];
      facts = {
        currentScore: `${state.battingTeam} ${state.totalRuns}/${state.wickets} (${overs} ov)`,
        targetRuns: state.targetRuns,
        lastCompletedInnings: latest
          ? {
              innings: latest.innings,
              battingTeam: latest.battingTeam,
              totalRuns: latest.totalRuns,
              wickets: latest.wickets,
              overs: formatOvers(latest.legalBalls),
              resultText: latest.resultText,
            }
          : null,
      };
      fallbackAnswer = latest
        ? `Last completed innings: ${latest.battingTeam} posted ${latest.totalRuns}/${latest.wickets} in ${formatOvers(latest.legalBalls)} overs.${
            latest.resultText ? ` Result: ${latest.resultText}.` : ''
          } Current: ${state.battingTeam} ${state.totalRuns}/${state.wickets} (${overs} ov).`
        : `${state.battingTeam} are ${state.totalRuns}/${state.wickets} (${overs} ov), chasing ${state.targetRuns}.`;
      break;
    }
  }

  // If no LLM is configured, return the strictly verified DB-grounded answer directly.
  if (!provider.isConfigured || !facts) {
    return {
      answer: fallbackAnswer,
      intent,
      grounded: true,
      provider: 'database-template',
    };
  }

  try {
    const result = await provider.complete({
      systemPrompt: `You are Krikbuzz Live's factual match assistant.
Answer the user's question in 1-2 concise sentences using ONLY the provided JSON facts.
STRICT RULES:
- Never invent or calculate new numbers not present verbatim in the JSON.
- Never mention players or events not in the JSON.
- If the JSON facts cannot answer the question, respond EXACTLY with: ${ASK_REFUSAL}`,
      userPrompt: JSON.stringify({ question, facts }),
      temperature: 0.1,
      maxTokens: 120,
    });

    const candidate = result.text.trim();
    if (candidate === ASK_REFUSAL) {
      return { answer: ASK_REFUSAL, intent, grounded: true, provider: result.provider };
    }

    if (!isNumericallyGrounded(candidate, facts)) {
      logger.warn('Ask the Match LLM output failed numeric grounding check; using verified DB template', {
        matchId,
        intent,
        candidate,
      });
      return {
        answer: fallbackAnswer,
        intent,
        grounded: true,
        provider: 'database-template-fallback',
      };
    }

    return {
      answer: candidate,
      intent,
      grounded: true,
      provider: result.provider,
    };
  } catch (err) {
    logger.warn('Ask the Match LLM failed; using verified DB template', {
      matchId,
      intent,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      answer: fallbackAnswer,
      intent,
      grounded: true,
      provider: 'database-template-fallback',
    };
  }
}
