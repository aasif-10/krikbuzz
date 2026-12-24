import { ServiceUnavailableError } from '../../utils/errors';
import { AiUnavailableError, getAiProvider, type AiProvider } from './provider';

export interface ModerationDecision {
  allowed: boolean;
  reason: string;
  provider: string;
}

// Fast deterministic pre-filter for severe slurs, threats, and overt abuse.
// Nuanced toxicity is always checked by the configured LLM moderation service.
const SEVERE_ABUSE_PATTERNS: RegExp[] = [
  /\b(kill yourself|kys|i will kill you|murder you|bomb threat)\b/i,
  /\b(f+u+c+k+|sh+i+t+|b+i+t+c+h+|a+s+s+h+o+l+e+|bastard|motherf\w+|cunt|dickhead|slut|whore|retard)\b/i,
  /\b(nigger|faggot|kike|chink)\b/i,
];

function checkDeterministicPreFilter(text: string): string | null {
  const normalized = text.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  for (const pattern of SEVERE_ABUSE_PATTERNS) {
    if (pattern.test(normalized)) {
      return 'Message contains prohibited abusive or threatening language';
    }
  }
  return null;
}

/**
 * Moderates fan chat before persistence or broadcast.
 * - Rejects obvious abuse immediately (deterministic pre-filter).
 * - Sends all other messages to the configured LLM provider for nuanced moderation.
 * - Explicitly throws ServiceUnavailableError (HTTP 503) if the LLM provider is
 *   unconfigured, times out, or fails — NEVER silently approving unmoderated text.
 */
export async function moderateChatMessage(
  text: string,
  provider: AiProvider = getAiProvider()
): Promise<ModerationDecision> {
  const preFilterReason = checkDeterministicPreFilter(text);
  if (preFilterReason) {
    return {
      allowed: false,
      reason: preFilterReason,
      provider: 'prefilter',
    };
  }

  if (!provider.isConfigured) {
    throw new ServiceUnavailableError(
      'Chat moderation service is not configured. Configure GEMINI_API_KEY or GROQ_API_KEY on the backend.',
      'MODERATION_UNAVAILABLE'
    );
  }

  try {
    const result = await provider.complete({
      systemPrompt:
        'You are a strict content moderation classifier for a family-friendly live cricket fan chat. Reject abusive, hateful, harassing, threatening, sexually explicit, or severe spam messages. Benign sports banter (e.g. "great shot", "unlucky bowler", "what a collapse") MUST be allowed. Respond ONLY with valid JSON: {"allowed": true|false, "reason": "brief reason"}.',
      userPrompt: JSON.stringify({ message: text }),
      temperature: 0,
      maxTokens: 100,
      jsonMode: true,
    });

    const parsed = JSON.parse(result.text) as { allowed?: unknown; reason?: unknown };
    if (typeof parsed.allowed !== 'boolean') {
      throw new AiUnavailableError('Moderation LLM returned malformed JSON payload');
    }

    return {
      allowed: parsed.allowed,
      reason:
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : parsed.allowed
            ? 'Approved'
            : 'Message violates community guidelines',
      provider: provider.name,
    };
  } catch (err) {
    if (err instanceof ServiceUnavailableError) throw err;
    throw new ServiceUnavailableError(
      `Chat moderation service is temporarily unavailable: ${
        err instanceof Error ? err.message : 'unknown error'
      }`,
      'MODERATION_UNAVAILABLE'
    );
  }
}
