# Krikbuzz Live

Real-time cricket match centre featuring a continuously running PostgreSQL-backed match simulator, native WebSockets (`/ws`) with race-condition-free reconnect replay, server-enforced over predictions and live leaderboard, Redis Pub/Sub multi-instance fan-out, rate-limited AI-moderated fan chat, asynchronous AI ball commentary, and a database-grounded **Ask the Match** assistant.

- **Live Frontend (Vercel):** https://krikbuzz-orcin.vercel.app
- **Live Backend (Render):** https://krikbuzz-live-backend-yejj.onrender.com
- **Health Check:** https://krikbuzz-live-backend-yejj.onrender.com/api/health
- **WebSocket:** `wss://krikbuzz-live-backend-yejj.onrender.com/ws?matchId=demo&since=0`
- **Architecture Deep Dive:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Walkthrough Notes:** [docs/walkthrough.md](docs/walkthrough.md)

---

## Test Logins & Access

- **Public (no login required):** Live scoreboard, ball-by-ball feed, scorecard, WebSocket `/ws`, `GET /api/matches/:id/balls`, leaderboard, chat history, and **Ask the Match** (`POST /api/matches/:id/ask`).
- **Fan account (predictions + sending chat):** Instant signup via `/signup` or `POST /api/auth/signup` (no email verification required; always assigned `role: "fan"`).
- **Admin account (`/simulate`):** Seeded via `ADMIN_EMAIL` / `ADMIN_PASSWORD` environment variables (default local email `admin@krikbuzz.live`). Production admin password is intentionally **not** committed to this public repository.

---

## Feature Status

| Feature | Status | Notes |
| --- | --- | --- |
| Live scoreboard & continuous `demo` simulator (3s/ball) | Live & Verified | Monotonic `last_seq` carried across innings and cycles (PG `FOR UPDATE` + advisory lock) |
| Native WebSocket `/ws?matchId=...&since=...` + replay | Live & Verified | Race-free register-and-buffer replay; 50-client local load test max `57.72ms` |
| Auth (signup/login/JWT/bcrypt) & RBAC (`fan` / `admin`) | Live & Verified | Forced `fan` on public signup; server-side `admin` guard on `/simulate` |
| Over predictions, atomic locking, scoring & leaderboard | Live & Verified | `10` exact / `3` adjacent / `0` miss; unique DB constraint + `over_locks` |
| Rate-limited, AI-moderated chat (`5 / 10s`, `422` / `503`) | Live & Verified | Atomic Redis Lua sliding window; strict `503` if LLM unavailable |
| Asynchronous AI ball commentary & innings highlights | Live (provider-quota dependent) | Non-blocking worker with HTTP `429` circuit-breaker + Gemini/Groq fallback |
| Grounded **Ask the Match** AI | Live & Verified | Predefined Prisma queries + numeric validator + explicit refusal for trivia |
| Redis Pub/Sub multi-instance fan-out | Live & Verified | Verified against local Redis 7 and deployed on Upstash Redis TLS |
| Minimal monochrome mobile-first UI | Live & Verified | Pure black & white responsive dashboard on Vercel |

---

## AI Usage Log

- **Development assistance:** Built with AI-assisted coding/review (scaffolding boilerplate, drafting test cases, reviewing concurrency edge cases, and iterating on UI styling). All architecture decisions, API contracts, database constraints, tests, and deployment configurations were inspected, executed, and verified directly against real PostgreSQL, Redis, Groq, Gemini, Render, and Vercel environments.
- **Runtime AI features:**
  - **Ball commentary:** Asynchronous LLM calls (`gemini-3.8-flash` primary / `openai/gpt-oss-20b` via Groq supported via `FallbackAiProvider`).
  - **Chat moderation:** Deterministic severe-abuse pre-filter + LLM JSON classifier (`allowed`, `reason`).
  - **Ask the Match:** Deterministic intent routing + PostgreSQL queries first; LLM only phrases pre-retrieved facts JSON with numeric validation.

---

## Features

- **Live Match Centre (`demo` match):** Runs continuously, generating realistic T20 deliveries (runs, boundaries, wickets, wides, no-balls, byes, leg-byes) at one ball every 3 seconds without resetting global sequence numbers across innings or match cycles.
- **Native WebSocket Streaming (`/ws`):** Uses `ws` (not Socket.IO) with strictly monotonic PostgreSQL-allocated sequence numbers and race-condition-free reconnect replay via `/ws?matchId=demo&since=123`.
- **Correct Cricket Scoring:** Legal-ball-only base-6 over formatting (`0.5` → `1.0` → `1.1`), current & required run rate, batter strike rates, bowler economy, maiden overs, and extras attribution computed server-side inside transactions.
- **Over Predictions & Leaderboard:** Authenticated fans predict the next over's run bucket (`0-5`, `6-10`, `11+`). Predictions lock atomically the instant the first delivery begins and score automatically when the over completes (`10` exact, `3` adjacent, `0` miss).
- **Rate-Limited, AI-Moderated Fan Chat:** Max **5 messages per user per 10 seconds** (atomic Redis Lua sliding window, with in-memory fallback). Messages pass through moderation *before* persistence or broadcast (rejected with HTTP `422`; explicit HTTP `503` if LLM moderation is unavailable).
- **Asynchronous AI Ball Commentary:** Non-blocking bounded-concurrency queue with retries, exponential backoff, and request timeouts. Ball deliveries always broadcast immediately even when the LLM is slow or unreachable.
- **Grounded Ask the Match AI:** Deterministic intent routing + safe predefined Prisma queries + numeric grounding validation. Refuses external trivia or unsupported questions with `"I can't answer that based on the available match data."`
- **Bonus — AI Innings Highlights:** Generates 3 grounded bullet highlights asynchronously when an innings finishes.
- **Horizontal Scaling Ready:** Redis Pub/Sub distributes events across multiple backend instances, while a dedicated PostgreSQL session advisory lock ensures only one active simulator runs for `demo`.

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 19, Vite 6, TypeScript, Tailwind CSS v4, React Router v7, TanStack Query v5, native `WebSocket` |
| **Backend** | Node.js 22+, Express 4, TypeScript, `ws` (native WebSockets), Prisma ORM, `pg`, `ioredis`, Zod, JWT, `bcryptjs`, Helmet |
| **Database** | PostgreSQL 16 (Neon / Supabase / Docker) |
| **Cache / PubSub** | Redis 7 (Upstash / Docker) — optional in single-instance local dev |
| **AI Providers** | Configurable `gemini` (default) or `groq` behind a unified `AiProvider` interface |
| **Deployment** | Frontend on Vercel, Backend Docker service on Render / Railway |

---

## System Architecture

```mermaid
flowchart LR
  subgraph Clients["Fans (Browser / Mobile)"]
    FE["React + Vite Frontend"]
    WSClient["Native WebSocket Client\n(/ws?matchId=demo&since=N)"]
  end

  subgraph Backend["Backend Cluster (Node.js + Express + ws)"]
    API["Express REST API\n(Auth, Matches, Predictions, Chat, Ask)"]
    WS["Native ws Server\n(Replay Buffer + Heartbeat)"]
    SIM["Ball Simulator\n(PG Advisory Lock)"]
    WORKER["Async Commentary Worker\n(Retries + Timeout)"]
    BUS["MatchEventBus"]
  end

  subgraph Data["Persistent & Distributed Infra"]
    PG[("PostgreSQL\nSource of Truth")]
    REDIS[("Redis\nPub/Sub + Rate Limiter")]
  end

  subgraph AI["Configurable LLM Provider"]
    LLM["Gemini / Groq API"]
  end

  FE -->|HTTPS REST| API
  WSClient <-->|WS /ws| WS
  API -->|Prisma tx| PG
  SIM -->|SELECT FOR UPDATE\n+ UNIQUE match_id,seq| PG
  SIM -->|Immediate publish| BUS
  SIM -->|Enqueue fire-and-forget| WORKER
  WORKER -->|Async completion| LLM
  WORKER -->|Save commentary| PG
  WORKER -->|Publish commentary| BUS
  API -->|Moderation / Ask| LLM
  API -->|Sliding window Lua| REDIS
  BUS <-->|PSUBSCRIBE krikbuzz:events:*| REDIS
  BUS --> WS
  WS -->|Historical catch-up\nseq > since| PG
```

---

## Project Structure

```text
krikbuzz-live/
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma          # Normalized 9-table PostgreSQL schema
│   │   └── seed.ts                # CLI seed runner (admin + demo match)
│   ├── src/
│   │   ├── config/                # Zod env config, Prisma/pg client, Redis, logger
│   │   ├── controllers/           # Thin Express controllers + Zod schemas
│   │   ├── middleware/            # JWT auth, role guard, error handler, rate limiter
│   │   ├── routes/                # Express /api router
│   │   ├── services/              # Auth, Match, Prediction, Chat, EventBus, Seed
│   │   │   └── ai/                # Provider abstraction, commentary, moderation, ask
│   │   ├── simulator/             # Engine (atomic tx) & Advisory-lock manager
│   │   ├── utils/                 # Pure cricket math, errors, serializers
│   │   ├── websocket/             # Native `ws` server & event types
│   │   ├── workers/               # Non-blocking retry queue for AI commentary
│   │   ├── app.ts                 # Express app factory
│   │   └── index.ts               # Server bootstrap & graceful shutdown
│   ├── tests/
│   │   ├── unit/                  # Cricket, auth/rate-limit, AI unit tests
│   │   ├── integration/           # API & WebSocket replay/race tests
│   │   └── load/                  # 50-client simultaneous WebSocket load test
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── components/            # Header, ScoreboardHero, BallFeed, Scorecard, Predict, Leaderboard, Chat, Ask
│   │   ├── context/               # AuthContext (JWT session management)
│   │   ├── hooks/                 # useMatchSocket (reconnect + replay + dedup)
│   │   ├── pages/                 # MatchCentrePage, LoginPage, SignupPage
│   │   ├── services/              # Typed REST & WebSocket URL builder
│   │   └── types/                 # Shared frontend contracts
│   └── vercel.json
├── docs/
│   └── walkthrough.md             # 20-minute technical walkthrough guide
├── docker-compose.yml             # Local PostgreSQL 16 + Redis 7
├── render.yaml                    # Render backend blueprint
├── .env.example
└── package.json                   # npm workspaces root
```

---

## Database Schema

All timestamps use PostgreSQL `TIMESTAMPTZ` (UTC).

- **`users`**: Accounts (`id`, unique `email`, `password_hash`, `name`, `role` enum `fan | admin`).
- **`matches`**: Match metadata (`id` e.g. `demo`, `title`, `team_a`, `team_b`, `overs_per_innings`, `status`).
- **`match_state`**: Single authoritative state row per match, locked via `SELECT ... FOR UPDATE` on every delivery and prediction submission (`cycle`, `last_seq`, `innings`, `total_runs`, `wickets`, `legal_balls`, extras breakdown, `striker`, `non_striker`, `bowler`, `target_runs`).
- **`balls`**: Append-only delivery ledger with **`UNIQUE (match_id, seq)`** and composite indexes on `(match_id, seq)`, `(match_id, cycle, innings, over)`, `(match_id, cycle, innings, batter)`, and `(match_id, cycle, innings, bowler)`. Stores `commentary`, `commentary_status`, attempts, and errors.
- **`innings_summaries`**: Completed innings records and 3 AI-generated highlights (`UNIQUE (match_id, cycle, innings)`).
- **`over_locks`**: Created atomically inside the ball-insertion transaction on the first delivery of an over (`UNIQUE (match_id, cycle, innings, over)`). Also stores `actual_runs`, `actual_bucket`, and `scored_at` once completed.
- **`predictions`**: Fan over predictions (`UNIQUE (match_id, user_id, cycle, innings, over)`).
- **`prediction_scores`**: Immutable server-computed points (`prediction_id` unique, indexed on `(match_id, user_id)`).
- **`chat_messages`**: Persisted, approved fan chat history (`INDEX (match_id, created_at)`).

---

## Local Setup

### Prerequisites
- Node.js `>= 20` (tested on Node `22.17.0`)
- Docker Desktop (recommended for PostgreSQL 16 + Redis 7), **or** external Neon/Supabase + Upstash URLs

### 1. Start PostgreSQL & Redis
```bash
docker compose up -d
```

### 2. Configure environment variables
Copy `.env.example` into `backend/.env` and `frontend/.env.example` into `frontend/.env`:
```bash
cp .env.example backend/.env
cp frontend/.env.example frontend/.env
```
Set `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and either `GEMINI_API_KEY` (with `AI_PROVIDER=gemini`) or `GROQ_API_KEY` (with `AI_PROVIDER=groq`).

### 3. Install dependencies & run database migrations
```bash
npm install
npm run db:generate
npx --workspace=backend prisma migrate dev --name init
npm run db:seed
```

### 4. Run development servers
```bash
npm run dev
```
- Backend API: `http://localhost:4000/api/health`
- WebSocket: `ws://localhost:4000/ws?matchId=demo&since=0`
- Frontend: `http://localhost:5173`

### How the simulator runs
When `SIMULATOR_AUTOSTART=true` (default), the backend ensures the `demo` match exists, acquires a dedicated session-level PostgreSQL advisory lock (`pg_try_advisory_lock(hash('krikbuzz-sim:demo'))`), and emits a delivery every `SIMULATOR_INTERVAL_MS` (default `3000ms`). Admins can also call `POST /api/matches/demo/simulate` with `{ "action": "start" | "pause" | "status" }`.

---

## Environment Variables

| Variable | Side | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | Backend | `4000` | HTTP + WebSocket listening port |
| `CORS_ORIGIN` | Backend | `http://localhost:5173` | Comma-separated allowed origins |
| `DATABASE_URL` | Backend | — | PostgreSQL connection string |
| `REDIS_URL` | Backend | `""` | Optional Redis connection string for Pub/Sub & rate limiting |
| `JWT_SECRET` | Backend | — | Secret key for JWT signing (use >= 32 random chars in prod) |
| `JWT_EXPIRES_IN` | Backend | `7d` | JWT expiration |
| `ADMIN_EMAIL` | Backend | `admin@krikbuzz.live` | Seeded admin login email |
| `ADMIN_PASSWORD` | Backend | — | Seeded admin password |
| `DEMO_MATCH_ID` | Backend | `demo` | Continuous live match ID |
| `SIMULATOR_AUTOSTART` | Backend | `true` | Auto-start `demo` simulator on boot |
| `SIMULATOR_INTERVAL_MS` | Backend | `3000` | Milliseconds between simulated deliveries |
| `OVERS_PER_INNINGS` | Backend | `20` | Overs per innings before switching/restarting cycle |
| `AI_PROVIDER` | Backend | `gemini` | `gemini`, `groq`, or `none` |
| `GEMINI_API_KEY` | Backend | `""` | Google Gemini API key |
| `GEMINI_MODEL` | Backend | `gemini-3.8-flash` | Gemini model ID |
| `GROQ_API_KEY` | Backend | `""` | Groq API key |
| `GROQ_MODEL` | Backend | `openai/gpt-oss-20b` | Groq model ID |
| `AI_TIMEOUT_MS` | Backend | `8000` | Hard timeout per LLM request |
| `AI_COMMENTARY_MAX_RETRIES` | Backend | `3` | Retry count with exponential backoff (never retries HTTP 429 or 4xx) |
| `AI_COMMENTARY_ONLY_WHEN_VIEWERS` | Backend | `false` | Optional guard to skip LLM commentary when 0 WS viewers are connected |
| `AI_RATE_LIMIT_COOLDOWN_MS` | Backend | `60000` | Circuit-breaker cooldown after HTTP 429 quota/rate-limit response |
| `VITE_API_URL` | Frontend | `http://localhost:4000` | Backend HTTP base URL |
| `VITE_WS_URL` | Frontend | `ws://localhost:4000/ws` | Backend native WebSocket URL |

---

## API Documentation

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ "status": "ok" }` |
| `GET` | `/api/health/details` | Public | Diagnostics (DB, EventBus mode, AI readiness, active sims) |
| `POST` | `/api/auth/signup` | Public | Registers a `fan` (ignores any supplied role) |
| `POST` | `/api/auth/login` | Public | Authenticates and returns `{ token, user }` |
| `GET` | `/api/auth/me` | Bearer | Returns the authenticated user |
| `GET` | `/api/matches` | Public | Lists matches including live `demo` state |
| `GET` | `/api/matches/:id` | Public | Match detail, derived scorecards, recent balls, over locks, innings summaries |
| `GET` | `/api/matches/:id/balls?since=123` | Public | Returns ALL deliveries with `seq > since` ordered ASC |
| `POST` | `/api/matches/:id/predictions` | Bearer | Submits `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/predictions` | Bearer | Current user's predictions and scored points |
| `GET` | `/api/matches/:id/leaderboard` | Public | Ranked fan leaderboard by total points |
| `POST` | `/api/matches/:id/chat` | Bearer | Rate-limited (5/10s), AI-moderated fan chat (`422` rejected, `503` unavailable) |
| `GET` | `/api/matches/:id/chat?limit=50` | Public | Persisted approved chat messages |
| `POST` | `/api/matches/:id/ask` | Public | Grounded Q&A `{ question }` → `{ answer, intent, grounded, provider }` |
| `POST` | `/api/matches/:id/simulate` | Admin | Idempotent simulation control (`start`, `resume`, `pause`, `status`) |

---

## WebSocket Contract & Reconnect Replay

Connect to:
```text
ws://<host>/ws?matchId=demo&since=125
```

Every delivery is emitted as an individual JSON message with top-level `type` and `seq`:
```json
{
  "type": "ball",
  "seq": 126,
  "innings": 1,
  "over": 5,
  "ball": 4,
  "batter": "Aarav Sharma",
  "bowler": "Mohit Yadav",
  "runs": 6,
  "extras": 0,
  "total_runs": 6,
  "is_wicket": false,
  "is_legal": true
}
```
Additional top-level scoreboard snapshot fields (`score_total`, `score_wickets`, `overs`, `run_rate`, `striker`, `non_striker`, `current_bowler`, `batting_team`, `bowling_team`, `target_runs`, `badge`) are included so the UI updates instantaneously without an extra REST round-trip.

Other message types: `connected`, `commentary`, `chat`, `leaderboard`, `innings_summary`, `match_status`.

### Race-condition-free Replay Algorithm
1. On connection, register the client immediately in `replaying` mode so incoming live events append to an in-memory per-client `buffer` instead of sending early.
2. Fetch all persisted balls from PostgreSQL where `match_id = ? AND seq > since` ordered `ASC`.
3. Send historical balls in strict ascending order, advancing `lastBallSeq`.
4. Drain `buffer`, sorting buffered `ball` events by `seq ASC` and skipping any event with `seq <= lastBallSeq` (deduplication).
5. Switch client to `live` mode. If a live `seq` ever arrives greater than `lastBallSeq + 1` (e.g., transient pub/sub reorder), the server buffers incoming events and fills the gap directly from PostgreSQL.

---

## AI Architecture

### 1. Asynchronous Ball Commentary
`simulateNextBall` commits the ball to PostgreSQL and immediately broadcasts `type: "ball"` on the EventBus. Only *after* broadcast does it enqueue the delivery in `AsyncCommentaryWorker` (bounded concurrency, retries with exponential backoff, per-request timeout). Once the LLM replies, commentary is persisted and broadcast as a separate `type: "commentary"` update.

### 2. Chat Moderation
A fast deterministic pre-filter blocks overt slurs/threats immediately (`422`), then remaining messages go to the configured LLM classifier expecting `{ "allowed": boolean, "reason": string }`. Rejected messages are never saved or broadcast. If no LLM key is configured or the LLM fails/times out, the API fails honestly with HTTP **`503`** rather than silently approving unmoderated text.

### 3. Ask the Match (Database Grounding)
1. Intent classification maps the question to predefined safe categories (`top_scorer`, `bowler_stats`, `player_stats`, `team_total`, `wickets`, `overs`, `run_rate`, `extras`, `boundaries`, `current_players`, `recent_deliveries`, `innings_summary`) or `unsupported`.
2. Predefined Prisma queries fetch verified ground-truth statistics (never generating SQL from user text).
3. If the intent is unsupported, refers to an unknown player/external trivia, or has no data yet, the endpoint returns `"I can't answer that based on the available match data."`.
4. When an LLM is configured to phrase the answer, every numeric token in the LLM output is checked against the ground-truth facts JSON (`isNumericallyGrounded`); if any number is ungrounded, the server falls back to the exact deterministic database template.

---

## Redis Pub/Sub Design

When `REDIS_URL` is provided:
- Backend instances connect two `ioredis` clients: `redisPub` (for `PUBLISH` and Lua sliding-window rate limiting) and `redisSub` (for `PSUBSCRIBE krikbuzz:events:*`).
- Instance A publishes `{ instanceId, matchId, event }` to `krikbuzz:events:<matchId>` and does **not** also emit locally — it receives the event back via `redisSub`, guaranteeing each connected socket receives each event once even in a multi-instance cluster.
- If `REDIS_URL` is empty or unreachable in local development, the backend logs a warning and degrades cleanly to a single-instance in-memory EventBus and rate limiter.

---

## Testing & Load Testing

```bash
# Unit tests (no DB required)
npm exec --workspace=backend -- vitest run tests/unit

# Full test suite (unit + PostgreSQL integration + WebSocket replay/race tests)
npm test

# 50-client simultaneous WebSocket load test
npm run load-test
# Or against a deployed endpoint:
TARGET_WS_URL=wss://your-backend.onrender.com/ws TARGET_MATCH_ID=demo npm run load-test
```

---

## Deployment

### Database (Neon / Supabase) & Redis (Upstash)
1. Provision a PostgreSQL database (copy `DATABASE_URL` with `?sslmode=require`).
2. Provision an Upstash Redis instance (copy `REDIS_URL` using `rediss://...`).

### Backend (Render Blueprint)
1. Connect this repository on Render and use `render.yaml` (Docker runtime, `backend/Dockerfile`).
2. `backend/Dockerfile` automatically runs `npx prisma migrate deploy && node dist/index.js` on startup.
3. Set secrets: `DATABASE_URL`, `REDIS_URL`, `CORS_ORIGIN` (your Vercel URL), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `GEMINI_API_KEY` or `GROQ_API_KEY`.
4. Verify `GET https://<backend>/api/health` returns `{"status":"ok"}`.

### Frontend (Vercel)
1. Import repository in Vercel with Root Directory set to `frontend`.
2. `frontend/vercel.json` handles React Router SPA fallback rewrites.
3. Set `VITE_API_URL=https://<backend>` and `VITE_WS_URL=wss://<backend>/ws`.
4. Deploy and verify live ball streaming, login, predictions, chat, and Ask the Match.

---

## Known Limitations

- **External API keys required for live LLM features:** Without `GEMINI_API_KEY` or `GROQ_API_KEY`, ball commentary marks deliveries honestly as `unavailable`, chat moderation returns HTTP `503` (for messages passing the deterministic pre-filter), and Ask the Match answers supported match questions using its verified database templates.
- **Unbounded replay on very old matches:** `GET /api/matches/:id/balls?since=0` intentionally returns every ball with `seq > since` as specified by the API contract; after days of continuous simulation, callers should pass their last seen `since` cursor (or introduce pagination/archival for historical cycles at scale).
- **Scale testing scope:** The included load-test script has been executed against local PostgreSQL with **50 simultaneous WebSocket clients** (`250/250` deliveries received, `0` missing, `0` duplicates, `min 17.55ms`, `p50 45.52ms`, `p95 57.44ms`, `max 57.72ms`). Multi-region 100,000-fan scaling has **not** been load-tested — see [docs/walkthrough.md](docs/walkthrough.md) for the honest bottleneck analysis and scaling roadmap.
