# Krikbuzz Live — 20-Minute Technical Walkthrough Guide

This guide equips you to walk an evaluator clearly through the architecture, guarantees, trade-offs, and failure modes of **Krikbuzz Live** — backed directly by code in this repository.

---

## 1. How a Reconnecting Fan Retrieves Missed Balls

- **Client side (`frontend/src/hooks/useMatchSocket.ts`):** Tracks the highest delivered sequence number in `lastSeqRef`. On reconnect (exponential backoff + jitter, or browser `online` event), it opens `/ws?matchId=demo&since=<lastSeqRef.current>`.
- **Server side (`backend/src/websocket/server.ts`):** Runs a 5-step **race-condition-free replay protocol**:
  1. Immediately registers the socket in `replaying` mode so any concurrent live events from `MatchEventBus` are appended to `session.buffer` instead of sent early.
  2. Queries PostgreSQL: `SELECT * FROM balls WHERE match_id = ? AND seq > since ORDER BY seq ASC`.
  3. Sends every historical delivery in strict ascending sequence order, updating `session.lastBallSeq`.
  4. Drains `session.buffer`, sorting buffered `ball` events by `seq ASC` and dropping any event with `seq <= session.lastBallSeq` (deduplication).
  5. Flips `session.mode = 'live'`. If a live `seq` ever arrives greater than `lastBallSeq + 1`, a DB gap-fill runs automatically so no ball is skipped.
- **Why this matters:** Querying PostgreSQL *before* subscribing would lose balls committed between the SQL read and subscribe call. Subscribing *before* querying without buffering would emit live ball `129` before historical ball `127`. Register-and-buffer closes both windows.

---

## 2. How Sequence Numbers Prevent Missing or Duplicate Deliveries

- Sequence numbers are **never** generated with an in-memory counter (`let seq = 0`).
- Inside `simulateNextBall` (`backend/src/simulator/engine.ts`), a PostgreSQL transaction locks the match's single state row with `SELECT * FROM match_state WHERE match_id = $1 FOR UPDATE`.
- It computes `nextSeq = state.last_seq + 1`, inserts the ball into `balls`, and updates `match_state.last_seq = nextSeq` atomically before committing.
- The `balls` table also enforces `UNIQUE (match_id, seq)` at the database level as a hard invariant.
- When an innings or full match cycle finishes, `cycle` increments and scores reset to `0/0`, **but `last_seq` never resets** — so reconnect cursors stay valid forever.
- Client-side `useMatchSocket` also ignores any incoming frame with `event.seq <= lastSeqRef.current`.

---

## 3. How the Scoreboard Stays Accurate

- All cricket arithmetic lives in pure tested helpers (`backend/src/utils/cricket.ts`):
  - **Overs:** Base-6 notation from legal balls only (`5` → `"0.5"`, `6` → `"1.0"`, `7` → `"1.1"`). Wides and no-balls do **not** increment `legalBalls`.
  - **Run rate:** `totalRuns / (legalBalls / 6)`, returning `0` safely when `legalBalls === 0` (e.g., wide on ball 1).
  - **Batters:** Wides do not count as balls faced; no-balls, byes, and leg-byes do.
  - **Bowlers:** Byes and leg-byes are not charged against bowler runs conceded; run outs are not credited as bowler wickets.
- Every ball row, `match_state` update, and `over_locks` insert commits inside **one PostgreSQL transaction**, so scoreboard totals and delivery history can never drift out of sync.
- The frontend updates totals immediately on each WebSocket `ball` frame and quietly refreshes the full derived scorecard from PostgreSQL.

---

## 4. How the Simulator Works (and Prevents Duplicates)

- `SimulatorManager` (`backend/src/simulator/manager.ts`) uses a **dedicated `pg.Client` session** (never a pooled Prisma query) to execute `SELECT pg_try_advisory_lock(hash('krikbuzz-sim:' + matchId))`.
- Session-level advisory locks are tied to the TCP connection lifetime:
  - Only **one** backend instance across a cluster can hold the lock for `demo`.
  - If the owning instance crashes or loses network connectivity, PostgreSQL automatically drops the lock, and standby instances' 5-second failover watchers acquire it seamlessly.
- `POST /api/matches/:id/simulate` is restricted to `role === 'admin'`, is idempotent, and handles start/resume/pause cleanly.
- Delivery generation (`generateRealisticDelivery`) uses realistic T20 weighted probabilities for dots, 1/2/3/4/6 runs, wides, no-balls, byes/leg-byes, and wickets, rotates strike on odd runs and end of overs, and rotates bowlers so no bowler bowls consecutive overs.

---

## 5. How Predictions Are Locked and Scored

- Fans submit `{ innings, over, bucket }` where `bucket ∈ { "0-5", "6-10", "11+" }`.
- `submitPrediction` (`backend/src/services/predictionService.ts`) opens a transaction and locks the same `match_state` row with `SELECT ... FOR UPDATE`, serializing directly against the simulator!
  - Rejects if the innings finished, the over already passed, or an `over_locks` row exists (`409 Conflict`).
  - Inserts into `predictions`, guarded by `UNIQUE (match_id, user_id, cycle, innings, over)`.
- The instant the simulator begins the first delivery of an over (even a wide/no-ball), it upserts `over_locks` inside that same ball transaction.
- When the 6th legal ball completes an over, the simulator sums `total_runs` of all balls in that over (including extras), determines the actual bucket, updates `over_locks`, inserts server-computed `prediction_scores` (`10` exact, `3` adjacent, `0` miss), and immediately broadcasts `type: "leaderboard"`.
- The frontend never sends or computes points.

---

## 6. How Redis Distributes Events Across Backend Instances

- `MatchEventBus` (`backend/src/services/eventBus.ts`) connects two `ioredis` clients (`redisPub` and `redisSub`) when `REDIS_URL` is configured.
- Instance A commits a ball and calls `PUBLISH krikbuzz:events:demo <envelope>`.
- **Crucial detail:** When Redis Pub/Sub is active, Instance A does **not** emit locally too — it relies on `redisSub` receiving the message back via `PSUBSCRIBE krikbuzz:events:*`. Both Instance A and Instance B then fan out exclusively to their own locally connected WebSocket clients.
- Redis also backs the atomic Lua sliding-window rate limiter (`backend/src/middleware/rateLimit.ts`) so the 5 messages / 10s chat quota holds across instances rather than per-process.
- When `REDIS_URL` is absent in single-instance dev, both gracefully fall back to in-memory implementations.

---

## 7. How AI Commentary Does Not Block Live Delivery

- Critical path in `simulateNextBall`:
  1. Commit delivery transaction to PostgreSQL.
  2. Broadcast `type: "ball"` immediately on the EventBus (milliseconds — zero LLM latency).
  3. Call `commentaryWorker.enqueueBallCommentary(...)` (fire-and-forget).
- `AsyncCommentaryWorker` (`backend/src/workers/commentaryWorker.ts`):
  - Bounded concurrency (`AI_COMMENTARY_CONCURRENCY`, default `2`).
  - Hard request timeout (`AI_TIMEOUT_MS`, default `8000ms` via `AbortController`).
  - Retries with exponential backoff (`AI_COMMENTARY_MAX_RETRIES`, default `3`).
  - Capped queue depth (`500`) so an extended LLM outage cannot leak heap memory.
  - On success: saves commentary to `balls` and broadcasts a separate `type: "commentary"` event.
  - On outage/unconfigured key: records `commentary_status = 'failed' | 'unavailable'` and logs structured error while the match keeps streaming smoothly.

---

## 8. How Ask the Match Avoids Hallucinating Statistics

- **No arbitrary SQL generation:** User questions never touch SQL strings.
- **Deterministic intent router (`classifyAskIntent`):** Maps supported questions to safe predefined Prisma/aggregation queries (`top_scorer`, `bowler_stats`, `player_stats`, `team_total`, `wickets`, `overs`, `run_rate`, `extras`, `boundaries`, `current_players`, `recent_deliveries`, `innings_summary`) and blocks external trivia/career questions (`OUT_OF_SCOPE_PATTERNS`).
- **Explicit refusal:** Unsupported questions, unknown players, or empty match states return exactly `"I can't answer that based on the available match data."`.
- **Numeric grounding check (`isNumericallyGrounded`):** When an LLM phrases the response from the retrieved facts JSON, every number extracted from the LLM output must exist in the serialized facts JSON. If the LLM hallucinates even a single digit, the backend discards it and returns the verified deterministic template derived directly from PostgreSQL.

---

## 9. What Becomes a Bottleneck at 100,000 Connected Fans

*(Honest engineering note: this project includes a 50-client load test script, not a 100,000-user benchmark.)*

At 100,000 concurrent fans, the bottlenecks in the current single/small-cluster design would be:
1. **Single-node WebSocket memory & event-loop fan-out:** Holding 100k TLS/WS connections on one Node.js process consumes gigabytes of RAM, file descriptors, and causes synchronous `JSON.stringify` / `ws.send` stalls across the loop.
2. **PostgreSQL reconnect storm ("thundering herd"):** If a backend node restarts, 20k+ clients reconnecting simultaneously with `?since=<seq>` will fire 20k parallel `SELECT * FROM balls WHERE seq > ?` queries against Postgres.
3. **Unbounded `balls` replay query:** Returning thousands of balls per reconnecting client without pagination or caching saturates DB I/O and egress bandwidth.
4. **Redis single-channel fan-out:** Every WS pod receiving and deserializing every chat/commentary message adds CPU overhead; high-frequency chat bursts can dwarf ball events.
5. **Derived scorecard queries:** Computing batting/bowling stats by scanning all innings balls on every `GET /api/matches/demo` refetch adds avoidable Postgres reads.
6. **LLM rate limits / latency on chat moderation:** At heavy chat volume, serial LLM moderation calls per message become expensive and slow.

---

## 10. How to Evolve the Architecture for Larger Traffic

- **Dedicated WebSocket gateway tier:** Run horizontally autoscaled stateless WS pods (10–25k connections per pod behind L7 load balancer / Envoy / AWS ALB with sticky upgrades off) using pre-serialized JSON buffers (`JSON.stringify` once per ball per pod, not per client!).
- **Read caching & coalescing for replay:** Cache recent ball slices (e.g., last 500 balls) in Redis Streams / sorted sets, add HTTP/WS reconnect jitter (`random(0, 5s)`), and serve historical `seq` chunks from a PostgreSQL read replica or CDN-cached immutable over snapshots.
- **Materialized scorecards:** Persist incremental batter/bowler stats tables (or Redis hashes updated atomically) instead of re-aggregating every ball on every read.
- **Backpressure & slow-client eviction:** Track `ws.bufferedAmount`; drop or disconnect stalled slow consumers rather than buffering unbounded memory.
- **Partitioned Pub/Sub / Kafka / NATS:** Move from single Redis Pub/Sub channel to Kafka/Redpanda or Redis Streams (with consumer groups) for durable fan-out and replay decoupling.
- **Chat sharding & tiered moderation:** Shard chat into match rooms/slow-mode tiers, batch/cache identical spam hashes, and use a fast local toxicity classifier ahead of LLM escalation.
- **Partition `balls` table:** Partition by `(match_id, created_at)` and archive old demo cycles to cold storage.
