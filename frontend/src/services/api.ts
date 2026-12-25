import type {
  AuthResponse,
  BallRecord,
  ChatMessageItem,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
  PredictionBucket,
  PredictionItem,
  User,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';
const TOKEN_KEY = 'krikbuzz_auth_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  retryAfterSeconds?: number;

  constructor(
    status: number,
    message: string,
    extra?: { code?: string; details?: unknown; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extra?.code;
    this.details = extra?.details;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const obj = data as {
      error?: string;
      code?: string;
      details?: unknown;
      retryAfterSeconds?: number;
    };
    throw new ApiError(res.status, obj.error || `Request failed (${res.status})`, {
      code: obj.code,
      details: obj.details,
      retryAfterSeconds: obj.retryAfterSeconds,
    });
  }

  return data as T;
}

export function buildWsUrl(matchId: string, since: number): string {
  const envWs = (import.meta.env.VITE_WS_URL as string | undefined)?.replace(/\/$/, '');
  if (envWs) {
    return `${envWs}?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
  }
  if (API_BASE) {
    const wsBase = API_BASE.replace(/^http/, 'ws');
    return `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
}

export const api = {
  // Auth
  signup: (payload: { name: string; email: string; password: string }) =>
    request<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => request<{ user: User }>('/api/auth/me'),

  // Matches
  listMatches: () => request<{ matches: MatchSummary[] }>('/api/matches'),
  getMatch: (matchId: string) => request<MatchDetail>(`/api/matches/${encodeURIComponent(matchId)}`),
  getBallsSince: (matchId: string, since: number) =>
    request<{ balls: BallRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(since))}`
    ),
  simulate: (matchId: string, action: 'start' | 'resume' | 'pause' = 'start') =>
    request<{ matchId: string; status?: string; alreadyRunning?: boolean; started?: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    ),

  // Predictions & leaderboard
  submitPrediction: (
    matchId: string,
    payload: { innings: number; over: number; bucket: PredictionBucket }
  ) =>
    request<{ prediction: Omit<PredictionItem, 'score'> }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  getMyPredictions: (matchId: string) =>
    request<{ predictions: PredictionItem[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`
    ),
  getLeaderboard: (matchId: string) =>
    request<{ matchId: string; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    ),

  // Chat
  getChat: (matchId: string, limit = 50) =>
    request<{ messages: ChatMessageItem[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`
    ),
  postChat: (matchId: string, text: string) =>
    request<{ message: ChatMessageItem }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ text }),
      }
    ),

  // Ask the Match
  askMatch: (matchId: string, question: string) =>
    request<{ answer: string; intent?: string; grounded?: boolean; provider?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ question }),
      }
    ),
};
