import { describe, expect, it } from 'vitest';
import {
  classifyAskIntent,
  isNumericallyGrounded,
} from '../../src/services/ai/askService';
import { generateBallCommentary } from '../../src/services/ai/commentaryService';
import { moderateChatMessage } from '../../src/services/ai/moderationService';
import {
  AiUnavailableError,
  FallbackAiProvider,
  UnconfiguredAiProvider,
  type AiProvider,
} from '../../src/services/ai/provider';
import { ServiceUnavailableError } from '../../src/utils/errors';

function createMockProvider(
  fn: () => Promise<string>
): AiProvider {
  return {
    name: 'mock',
    model: 'mock-1',
    isConfigured: true,
    async complete() {
      const text = await fn();
      return { text, provider: 'mock', model: 'mock-1' };
    },
  };
}

describe('AI services unit tests', () => {
  it('blocks overt abuse immediately via deterministic pre-filter', async () => {
    const decision = await moderateChatMessage('you are a bastard', new UnconfiguredAiProvider());
    expect(decision.allowed).toBe(false);
    expect(decision.provider).toBe('prefilter');
  });

  it('throws HTTP 503 explicitly when moderation LLM is unconfigured', async () => {
    await expect(
      moderateChatMessage('What a glorious cover drive!', new UnconfiguredAiProvider())
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('throws HTTP 503 explicitly when moderation LLM times out or fails', async () => {
    const failing = createMockProvider(async () => {
      throw new AiUnavailableError('timeout');
    });
    await expect(moderateChatMessage('Nice bowling!', failing)).rejects.toBeInstanceOf(
      ServiceUnavailableError
    );
  });

  it('returns LLM moderation decisions accurately', async () => {
    const allowProvider = createMockProvider(async () =>
      JSON.stringify({ allowed: true, reason: 'benign fan cheer' })
    );
    const allow = await moderateChatMessage('Go Mavericks!', allowProvider);
    expect(allow.allowed).toBe(true);

    const blockProvider = createMockProvider(async () =>
      JSON.stringify({ allowed: false, reason: 'harassment' })
    );
    const block = await moderateChatMessage('You stink and should leave forever loser', blockProvider);
    expect(block.allowed).toBe(false);
    expect(block.reason).toBe('harassment');
  });

  it('classifies Ask the Match intents and refuses external trivia', () => {
    const roster = ['Aarav Sharma', 'Mohit Yadav'];
    expect(classifyAskIntent('Who is the top scorer?', roster).intent).toBe('top_scorer');
    expect(classifyAskIntent('What is the current run rate?', roster).intent).toBe('run_rate');
    expect(classifyAskIntent('Show last 5 balls', roster)).toEqual({
      intent: 'recent_deliveries',
      requestedCount: 5,
    });
    expect(classifyAskIntent('How many runs did Aarav Sharma score?', roster)).toEqual({
      intent: 'player_stats',
      matchedPlayer: 'Aarav Sharma',
    });
    expect(classifyAskIntent('Who won the 2011 World Cup?', roster).intent).toBe('unsupported');
    expect(classifyAskIntent('What is Virat Kohli career average?', roster).intent).toBe(
      'unsupported'
    );
  });

  it('detects hallucinated numbers in Ask the Match LLM outputs', () => {
    const facts = { topScorer: { name: 'Aarav Sharma', runs: 42, balls: 28, strikeRate: 150 } };
    expect(
      isNumericallyGrounded('Aarav Sharma leads with 42 runs from 28 balls (SR 150).', facts)
    ).toBe(true);
    expect(
      isNumericallyGrounded('Aarav Sharma leads with 55 runs from 28 balls.', facts)
    ).toBe(false);
  });

  it('generates clean single-line ball commentary via provider', async () => {
    const provider = createMockProvider(
      async () => ' "Aarav cracks a gorgeous four\nthrough the covers!" '
    );
    const line = await generateBallCommentary(
      {
        innings: 1,
        over: 2,
        ball: 3,
        batter: 'Aarav Sharma',
        bowler: 'Mohit Yadav',
        runs: 4,
        extras: 0,
        extraType: null,
        totalRuns: 4,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        isLegal: true,
        scoreTotal: 18,
        scoreWickets: 0,
        scoreLegalBalls: 9,
      },
      provider
    );
    expect(line).toBe('Aarav cracks a gorgeous four through the covers!');
  });

  it('falls back to secondary AI provider when primary returns HTTP 429', async () => {
    const primary = createMockProvider(async () => {
      throw new AiUnavailableError('quota exceeded', 429);
    });
    const secondary = createMockProvider(async () => 'Fallback commentary line.');
    const combined = new FallbackAiProvider(primary, secondary);

    const res = await combined.complete({
      systemPrompt: 'sys',
      userPrompt: 'usr',
    });
    expect(res.text).toBe('Fallback commentary line.');
  });
});
