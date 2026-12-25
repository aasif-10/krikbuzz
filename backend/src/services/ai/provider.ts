import { env } from '../../config/env';

export interface AiCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}

export interface AiCompletionResult {
  text: string;
  provider: string;
  model: string;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  readonly isConfigured: boolean;
  complete(request: AiCompletionRequest): Promise<AiCompletionResult>;
}

export class AiUnavailableError extends Error {
  public readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'AiUnavailableError';
    this.statusCode = statusCode;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiUnavailableError(`AI provider request timed out after ${timeoutMs}ms`);
    }
    throw new AiUnavailableError(
      `AI provider network error: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }
}

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  readonly model: string;
  private readonly apiKey: string;

  constructor(apiKey: string, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  get isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.isConfigured) {
      throw new AiUnavailableError('GEMINI_API_KEY is not configured');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const body = {
      systemInstruction: {
        parts: [{ text: request.systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: request.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: request.temperature ?? 0.3,
        maxOutputTokens: request.maxTokens ?? 256,
        ...(request.jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      request.timeoutMs ?? env.AI_TIMEOUT_MS
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new AiUnavailableError(
        `Gemini API returned HTTP ${res.status}: ${errText.slice(0, 200)}`,
        res.status
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      throw new AiUnavailableError('Gemini API returned an empty completion');
    }

    return { text, provider: this.name, model: this.model };
  }
}

export class GroqProvider implements AiProvider {
  readonly name = 'groq';
  readonly model: string;
  private readonly apiKey: string;

  constructor(apiKey: string, model: string) {
    this.apiKey = apiKey;
    this.model = model;
  }

  get isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.isConfigured) {
      throw new AiUnavailableError('GROQ_API_KEY is not configured');
    }

    const isGptOss = this.model.startsWith('openai/gpt-oss');
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: 'system', content: request.systemPrompt },
        { role: 'user', content: request.userPrompt },
      ],
      temperature: request.temperature ?? 0.3,
      max_tokens: isGptOss ? Math.max(request.maxTokens ?? 256, 256) : (request.maxTokens ?? 256),
    };
    if (isGptOss) {
      body.reasoning_effort = 'low';
    }
    if (request.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetchWithTimeout(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
      },
      request.timeoutMs ?? env.AI_TIMEOUT_MS
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new AiUnavailableError(
        `Groq API returned HTTP ${res.status}: ${errText.slice(0, 200)}`,
        res.status
      );
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new AiUnavailableError('Groq API returned an empty completion');
    }

    return { text, provider: this.name, model: this.model };
  }
}

export class FallbackAiProvider implements AiProvider {
  readonly name: string;
  readonly model: string;
  private readonly primary: AiProvider;
  private readonly secondary: AiProvider;

  constructor(primary: AiProvider, secondary: AiProvider) {
    this.primary = primary;
    this.secondary = secondary;
    this.name = `${primary.name}+${secondary.name}`;
    this.model = `${primary.model}|${secondary.model}`;
  }

  get isConfigured(): boolean {
    return this.primary.isConfigured || this.secondary.isConfigured;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.primary.isConfigured) {
      return this.secondary.complete(request);
    }
    try {
      return await this.primary.complete(request);
    } catch (primaryErr) {
      if (this.secondary.isConfigured) {
        return this.secondary.complete(request);
      }
      throw primaryErr;
    }
  }
}

export class UnconfiguredAiProvider implements AiProvider {
  readonly name = 'none';
  readonly model = 'none';
  readonly isConfigured = false;

  async complete(): Promise<AiCompletionResult> {
    throw new AiUnavailableError(
      'No AI provider is configured. Set AI_PROVIDER and GEMINI_API_KEY or GROQ_API_KEY.'
    );
  }
}

let activeProvider: AiProvider | null = null;

export function createAiProviderFromEnv(): AiProvider {
  const gemini = env.GEMINI_API_KEY.trim()
    ? new GeminiProvider(env.GEMINI_API_KEY, env.GEMINI_MODEL)
    : null;
  const groq = env.GROQ_API_KEY.trim()
    ? new GroqProvider(env.GROQ_API_KEY, env.GROQ_MODEL)
    : null;

  if (env.AI_PROVIDER === 'gemini') {
    if (gemini && groq) return new FallbackAiProvider(gemini, groq);
    if (gemini) return gemini;
    if (groq) return groq;
    return new UnconfiguredAiProvider();
  }

  if (env.AI_PROVIDER === 'groq') {
    if (groq && gemini) return new FallbackAiProvider(groq, gemini);
    if (groq) return groq;
    if (gemini) return gemini;
    return new UnconfiguredAiProvider();
  }

  return new UnconfiguredAiProvider();
}

export function getAiProvider(): AiProvider {
  if (!activeProvider) {
    activeProvider = createAiProviderFromEnv();
  }
  return activeProvider;
}

/**
 * Allows unit/integration tests to inject a deterministic mock AI provider.
 */
export function setAiProvider(provider: AiProvider | null): void {
  activeProvider = provider;
}
