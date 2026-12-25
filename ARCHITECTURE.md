# Krikbuzz Live — Architecture

This document summarizes the system architecture, data model, real-time reliability guarantees, AI integration boundaries, and engineering trade-offs behind **Krikbuzz Live**.

---

## 1. System Diagram

```mermaid
flowchart LR
  subgraph Clients["Clients (Browser / Mobile / Tests)"]
    UI["React 19 + Vite Frontend\n(Vercel)"]
    WS["Native WebSocket Client\n/ws?matchId=demo&since=N"]
  end

  subgraph Backend["Backend Service (Render Docker — Node.js + Express + ws)"]
    API["Express REST API\n(Auth, Matches, Predictions, Chat, Ask)"]
    WSS["MatchWebSocketServer\n(Replay Buffer + Heartbeat)"]
    SIM["Ball Simulator\n(3s interval, PG Advisory Lock)"]
    WORKER["AsyncCommentaryWorker\n(Concurrency, Timeout, 429 Circuit-Breaker)"]
    BUS["MatchEventBus"]
  end

  subgraph Infra["State & Messaging"]
    PG[("PostgreSQL (Neon)\nSource of Truth")]
    REDIS[("Redis (Upstash TLS)\nPub/Sub + Lua Rate Limiter")]
  end

  subgraph AI["Configurable LLM Providers"]
    LLM["Gemini / Groq\n(FallbackAiProvider)"]
  end

  UI -->|HTTPS REST| API
  WS <-->|WSS /ws| WSS
  API -->|Prisma transactions| PG
  SIM -->|SELECT FOR UPDATE\n+ UNIQUE match_id,seq| PG
  SIM -->|Immediate publish| BUS
  SIM -->|Fire-and-forget enqueue| WORKER
  WORKER -->|Async completion| LLM
  WORKER -->|Persist commentary| PG
  WORKER -->|Publish commentary update| BUS
  API -->|Moderation / Grounded Ask| LLM
  API -->|Sliding-window Lua script| REDIS
  BUS <-->|PSUBSCRIBE krikbuzz:events:*| REDIS
  BUS --> WSS
  WSS -->|Historical catch-up seq > since| PG
```

---

## 2. Core Data Flows

### Delivery & Non-Blocking Commentary
1. `SimulatorManager` holds a dedicated session-level PostgreSQL advisory lock (`pg_try_advisory_lock(hash('krikbuzz-sim:demo'))`) on a non-pooled `pg.Client` connection so only one instance runs the `demo` simulator even across multi-instance deploys.
2. Inside one PostgreSQL transaction (`simulateNextBall`), the server locks `match_state` with `SELECT ... FOR UPDATE`, allocates `nextSeq = last_seq + 1`, upserts `over_locks` on the first delivery of an over, inserts the `balls` row, updates `match_state`, and (on the 6th legal ball) scores pending predictions and updates `over_locks`.
3. When an innings or cycle ends, scores reset for the next innings/cycle while `last_seq` **continues monotonically** — reconnect cursors never break.
4. Immediately after commit, `MatchEventBus.publish` emits `type: "ball"` to Redis Pub/Sub (never waiting on any LLM).
5. `AsyncCommentaryWorker` runs afterward with bounded concurrency, timeouts, and an HTTP `429` circuit-breaker (no retry storms; 60s cooldown), then persists commentary and publishes a separate `type: "commentary"` update.

### Race-Condition-Free WebSocket Reconnect Replay
When a client connects to `/ws?matchId=demo&since=125`:
1. The server registers the socket immediately in `replaying` mode so incoming live events append to a per-client `buffer` instead of overtaking history.
2. It fetches all balls with `seq > 125` ordered `ASC` from PostgreSQL.
3. It transmits those historical deliveries in order, advancing `lastBallSeq`.
4. It drains `buffer`, sorting buffered `ball` events by `seq ASC` and deduplicating any `seq <= lastBallSeq`.
5. It flips to `live` mode. If a live ball ever arrives with `seq > lastBallSeq + 1`, the server performs an automatic PostgreSQL gap-fill.

---

## 3. Data Model (PostgreSQL via Prisma)

All timestamps are stored as `TIMESTAMPTZ(3)` (UTC).

| Table | Purpose | Key Constraints & Indexes |
| --- | --- | --- |
| `users` | Fan and admin accounts (`bcrypt` hashes, `UserRole` enum) | `PK(id)`, `UNIQUE(email)` |
| `matches` | Match metadata (`demo`, teams, overs per innings, status) | `PK(id)` |
| `match_state` | Authoritative live state row locked with `SELECT ... FOR UPDATE` | `PK(match_id) FK->matches` |
| `balls` | Append-only delivery ledger + commentary status/error | `UNIQUE(match_id, seq)`, indexes on `(match_id, seq)`, `(match_id, cycle, innings, over)`, batter, bowler |
| `innings_summaries` | Completed innings totals + 3 grounded highlights | `UNIQUE(match_id, cycle, innings)` |
| `over_locks` | Over start lock + completion run total/bucket | `UNIQUE(match_id, cycle, innings, over)` |
| `predictions` | Authenticated fan bucket picks (`0-5`, `6-10`, `11+`) | `UNIQUE(match_id, user_id, cycle, innings, over)` |
| `prediction_scores` | Server-computed immutable scores (`10` / `3` / `0`) | `UNIQUE(prediction_id)`, indexes on `(match_id, user_id)`, `(match_id, points)` |
| `chat_messages` | Approved, persisted fan chat messages | `INDEX(match_id, created_at)` |

---

## 4. Key Engineering Trade-Offs

| Decision | Choice Made | Trade-Off & Rationale |
| --- | --- | --- |
| **WebSocket transport** | Native `ws` on `/ws` | Directly satisfies the exact `/ws?matchId=...&since=...` contract with minimal framing overhead and single-pass pre-serialized fan-out (`JSON.stringify` once per event), rather than Socket.IO's custom protocol. |
| **Sequence allocation** | PostgreSQL `SELECT ... FOR UPDATE` + `UNIQUE(match_id, seq)` | Slightly slower than an in-memory counter or Redis `INCR`, but guarantees strict crash-safe monotonicity aligned atomically with the ball row and scoreboard state. |
| **Single active simulator** | Dedicated `pg.Client` session advisory lock | Ties lock lifetime directly to the TCP connection (automatic failover on crash — proven during Render rolling deploys) without needing ZooKeeper/etcd. Requires a **direct** (non-PgBouncer `-pooler`) PostgreSQL host on Neon. |
| **Multi-instance Pub/Sub** | Redis Pub/Sub (`PSUBSCRIBE krikbuzz:events:*`) | When Redis is active, the publishing instance does *not* also emit locally — it receives its own message back via `redisSub`, preventing duplicate broadcasts across instances. Falls back cleanly to in-memory `EventEmitter` when Redis is absent in local dev. |
| **Chat moderation on LLM failure** | Strict fail-closed (`HTTP 503`) | Never silently approves unmoderated text when the LLM is unconfigured or quota-limited. Deterministic pre-filter still rejects overt slurs/threats immediately with `HTTP 422`. |
| **Ask the Match grounding** | Deterministic intent router + predefined Prisma queries + numeric validator | Avoids arbitrary SQL generation and blocks out-of-scope trivia. Any ungrounded number in an LLM reply triggers fallback to the verified database template. |
| **Scorecard computation** | Derived from `balls` on read | Zero risk of drift between ledger and scorecard for a 20-over innings (~120 balls). At massive read concurrency, materialized batter/bowler summary tables would reduce read load. |
| **AI free-tier resilience** | HTTP `429` circuit-breaker + `FallbackAiProvider` + optional viewer guard | Stops 4× retry storms from draining daily quotas and supports Gemini/Groq failover while keeping live ball delivery completely decoupled from LLM availability. |

---

## 5. Bottlenecks at Scale (Honest Limits)

Local load testing verified **50 simultaneous WebSocket clients** (`250/250` deliveries, `0` missing, `0` duplicates, `max 57.72ms` latency). Scaling to **100,000+ concurrent fans** has **not** been tested and would require:
1. Dedicated horizontally scaled WS gateway pods (10–25k sockets/pod) with slow-consumer `bufferedAmount` eviction.
2. Reconnect jitter + Redis-cached recent ball slices to prevent PostgreSQL thundering-herd queries on pod restarts.
3. Paginated historical ball replay instead of unbounded `since=0` responses.
4. Materialized batter/bowler scorecard tables and partitioned/archived `balls` tables.
5. Partitioned streaming bus (Kafka / Redpanda / Redis Streams) and tiered chat moderation ahead of LLM escalation.
