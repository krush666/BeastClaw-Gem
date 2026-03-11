# Agentic Workflow

This document maps the full runtime flow of BeastClaw as implemented in the current codebase.
It is written as an engineering reference so you can compare this architecture to another app and identify deltas.

## 1) Runtime Topology

- Backend gateway/API server: `src/server.ts`
- Provider client (LLM): `src/haimaker.ts`
- Tool dispatcher/registry: `src/tool-runner.ts`
- Tool implementations: `src/tools/*.ts`
- Subagent queue/executor: `src/spawner.ts`
- Subagent loop runner: `skills/spawn/spawn_runner.js`
- Persistence: `src/db.ts` (sql.js + file persistence to `beastclaw.db`)
- Frontend dashboard/chat: `public/index.html`, `public/app.js`
- Optional Discord bridge: `src/gateway.ts`

## 2) Startup Sequence

When `src/server.ts` boots:

1. Loads env vars with `dotenv`.
2. Initializes DB with `initDB()` from `src/db.ts`.
3. Registers cron spawn callback (`registerSpawnFn`) and boots persisted cron jobs (`bootCronJobs`).
4. Runs temp cleanup for stale subagent work dirs (`cleanupStaleTmpRuns`).
5. Starts HTTP server on `PORT` (default `18789`).

Important startup side effects:

- `beastclaw.db` is loaded/created and schema is bootstrapped.
- `workspace/tmp/*` old run folders are cleaned according to retention.

## 3) Auth Model

Server endpoints use a bearer check in `authMiddleware`:

- Header: `Authorization: Bearer <token>`
- Expected token: `BEASTCLAW_TOKEN` from `.env`
- If `BEASTCLAW_TOKEN` is empty, auth is effectively open.

Frontend `public/app.js` uses a fixed local token:

- `const authToken = 'beastclaw-local-token'`
- This must match `BEASTCLAW_TOKEN` in your env for authenticated routes.

## 4) Chat Pipeline (`POST /chat/completions`)

Core implementation: `src/server.ts`.

### 4.1 Input assembly

Incoming payload fields:

- `messages` (array of `{ role, content }`)
- optional `model`
- optional `thread_id`

Server resolves:

- `resolvedModel`: request model or `HAIMAKER_CONFIG.models.primary`
- `resolvedThreadId`: request thread or new UUID

### 4.2 Identity and System Prompt Injection

Identity source:

- File: `workspace/identity.md`
- Loaded and clamped by `clampIdentity` (`MAX_IDENTITY_CHARS`, default `1200`)

System prompt object (`BEAST_SYSTEM`) is built at request time and includes:

- The identity content from `workspace/identity.md`
- Tool manifest (`TOOL_MANIFEST` JSON string)
- DB awareness and write/read guidance
- Tool-call XML format rules
- Maton skill-first rules
- Imperative behavior rules
- Memory flow rules

Critical precedence behavior:

- Client-provided `system` messages are dropped.
- Server always builds final outbound messages as:
  - `[BEAST_SYSTEM, ...nonSystemMessages]`

This is the single source of truth for persona/instructions.

### 4.3 Context clamping

`clampContext` keeps only a small sliding window:

- `MAX_CONTEXT_MESSAGES` default `5`
- Preserves first `system` message
- Keeps last `MAX_CONTEXT_MESSAGES - 1` non-system turns

This applies to the in-flight agent loop payload sent to provider.

### 4.4 Persisted thread history vs outbound context

Thread history is persisted in DB table `thread_history` via `appendMessage`.
Outbound model context is *not* full thread history; it is only the clamped runtime window.

So there are two different scopes:

- Storage scope: many historical messages in DB
- Model scope: tiny clamped subset sent upstream each loop

### 4.5 Agentic loop in server

The server runs a local loop before returning final response:

1. Set activity `thinking`.
2. Call provider (`haimakerChat`) with current clamped messages.
3. Save cleaned assistant text to thread (`stripThinkBlocks`).
4. Check for `<tool_call>...</tool_call>`.
5. If tool call exists, execute tool and append `[TOOL RESULT]` into loop messages.
6. Repeat until:
   - No tool call (final text response), or
   - max loop steps reached (`MAX_AGENTIC_STEPS`, default `8`), or
   - async path (`agent.spawn`) returns early.

### 4.6 Tool-call parsing and recovery

Tool-call parser path:

- Extracts XML `<tool_call>`
- Cleans JSON via `cleanJson`
- Parses via `parseToolCallJson`

If malformed JSON:

- Does not hard-fail immediately
- Appends corrective system message to loop
- Increments loop and retries model generation

### 4.7 Status messages and pollution control

Status messages can be persisted, but now default off:

- Env flag: `PERSIST_STATUS_MESSAGES` default `false`
- Helper: `maybeAppendStatusMessage(...)`

This prevents `STATUS | ...` noise from entering thread history and displacing real intent in short context windows.

### 4.8 Debug prompt capture

Server records last outbound payload per thread in-memory:

- Map: `lastPromptByThread`
- Endpoint: `GET /api/debug/last-prompt?thread_id=<id>`

This returns exact model, loop index, and message payload sent to provider.

## 5) Provider Behavior (`src/haimaker.ts`)

Provider call details:

- Endpoint: `${AI_BASE_URL}/chat/completions` (default `https://api.haimaker.ai/v1/chat/completions`)
- Timeout: `HAIMAKER_TIMEOUT_MS` default `180000`
- Retries: `HAIMAKER_MAX_RETRIES` default `1`
- Retry delay: `HAIMAKER_RETRY_DELAY_MS` default `1500`
- Max tokens default: `HAIMAKER_MAX_TOKENS` default `32000`

API key selection:

- Primary model -> `AI_API_KEY`
- Subagent/gpt model path -> `SUB_AGENT_API_KEY` fallback to `AI_API_KEY`

Retryable errors include:

- timeouts
- 524 upstream timeout
- transient network errors (`ECONNRESET`, `ENOTFOUND`, etc.)

## 6) Tool Layer (`src/tool-runner.ts`)

`runTool` dispatches all tool calls from the main loop and subagents.

Important behaviors:

- Repairs some hallucinated arg shapes
- Maps nested `tool/args` shapes
- Logs every tool call and duration
- Returns standardized `{ tool, ok, data|error, durationMs }`

Current notable tools:

- FS: `fs.read/write/append/list/find/...`
- DB: `db.query` (read-only), `db.event.add` (events), `db.exec` (general writes)
- Email: `email.send/text/html/artifact/verify` (failures throw)
- Cron: schedule/list/run_now/etc.
- HTTP/API: `http.api` with env token interpolation support
- TickTick deterministic sync: `ticktick.sync`
- Agents: `agent.spawn`, `agent.skills`

## 7) TickTick Sync Path (Current Best Path)

Deterministic one-shot tool:

- `ticktick.sync` in `src/tools/ticktick-tool.ts`

Flow:

1. Verify active Maton TickTick connection via `ctrl.maton.ai`.
2. Fetch projects via `gateway.maton.ai/ticktick/open/v1/project`.
3. For each project, fetch project data/tasks.
4. Insert tasks into local `events` table with:
   - `title`
   - `details` from content/priority/tags
   - `date` from due/start date
   - `source` = `ticktick:<taskId>`
5. De-duplicate by existing `events.source`.
6. Return summary:
   - `fetched`
   - `inserted`
   - `skipped`
   - `completedSkipped`
   - `errors`

Auth fallback for Maton:

- In `http.api`, if token is empty and URL host is `gateway.maton.ai` or `ctrl.maton.ai`,
  it auto-falls back to `MATON_API_KEY`.

## 8) Subagent Architecture

### 8.1 Queue and spawn (`src/spawner.ts`)

`spawnTask(...)`:

1. Creates run row in `spawn_runs` with `pending`.
2. Writes a system entry in run thread history.
3. Schedules async execution (`setImmediate`).
4. Returns `{ run_id, status: 'queued' }`.

`runTask(...)`:

1. Creates work dir: `workspace/tmp/<run_id>`.
2. Marks run `running`.
3. Spawns node process for `skills/spawn/spawn_runner.js`.
4. Streams stdout/stderr.
5. On success:
   - reads `artifact.md` if present
   - marks run `complete`
   - stores output/artifact
   - announces result to channel
6. On failure:
   - marks run `failed`
   - announces error

### 8.2 Subagent loop (`skills/spawn/spawn_runner.js`)

Runner has its own agentic loop and local context controls:

- `SUBAGENT_MAX_ITERATIONS` default `60`
- `SUBAGENT_MAX_CONTEXT_MESSAGES` default `18`
- `SUBAGENT_MAX_TOOL_RESULT_CHARS` default `2500`

Key features:

- Loads identity from `WORKSPACE_PATH/identity.md`
- Fetches tool manifest from `/internal/tools`
- Supports multiple tool-call formats:
  - XML `<tool_call>`
  - codex-style `to=tool ... <|message|>{...}<|call|>`
  - JSON fallback
- Rejects false completion like "No task provided" when task exists
- Enforces email-send completion for email tasks
- Retries only transient gateway errors
- Normalizes bad `fs.list` empty path to `.`

Output contract:

- Must emit `<artifact>...</artifact>` to complete cleanly
- Writes final markdown artifact to `workspace/tmp/<run_id>/artifact.md`

## 9) Persistence and Data Model (`src/db.ts`)

DB engine:

- `sql.js` (in-memory sqlite engine)
- Persisted to disk file `beastclaw.db` after each write

Core tables:

- `spawn_runs`
- `thread_history`
- `idempotency_keys`
- `documents`
- `contacts`
- `facts`
- `events`

Message storage:

- Every persisted chat/system/assistant line goes to `thread_history`
- APIs:
  - `getThread(thread_id, limit=50)`
  - `getThreadSince(thread_id, afterId, limit=50)`
  - `clearThread(thread_id)`

## 10) Frontend Message Caching and Polling (`public/app.js`)

Client-side state:

- `chatMessages` array (local in-memory)
- `currentThreadId` default `beast-dashboard`
- `MAX_CONTEXT_MESSAGES` client default `5` (outbound trimming)
- `lastHistoryId` for incremental thread polling

Send flow:

1. Append user message to UI + `chatMessages`.
2. Send `chatMessages.slice(-MAX_CONTEXT_MESSAGES)` to `/chat/completions`.
3. Include `thread_id: currentThreadId`.
4. Render assistant response.

Polling:

- Health: every 10s (`/api/status`)
- Activity: every 2s (`/api/activity`)
- Overview: every 3s (`/api/overview`)
- Chat thread: every 2s (`/agent/runs/<thread_id>/thread?since_id=...`)

History rendering filters:

- Ignores `system` role messages
- Ignores assistant messages containing `<tool_call>`
- Ignores `[TOOL RESULT]`
- Ignores `**Progress:**` entries

New session reset:

- `/newproject` command or New Chat button
- Calls `POST /api/newproject` with old `thread_id`
- Server clears thread, resets activity, clears pending announcements
- Client receives new `thread_id` and resets local UI cache

## 11) Cache and Context Summary

There are 4 distinct "memory layers":

1. **Frontend local cache**
   - `chatMessages`, `lastHistoryId`, `currentThreadId`
2. **DB thread history**
   - long-lived `thread_history` rows
3. **Server runtime loop context**
   - clamped in-memory `currentMessages` per request
4. **Subagent runner loop context**
   - separate clamped context in `spawn_runner.js`

Misbehavior often comes from confusion between these layers.
For example, a long thread in DB does not mean the model sees all of it.

## 12) Why "forgets task" happens in this architecture

Most common causes in current design:

- Very small context windows (`5` main, `18` subagent) + verbose system prompt.
- Extra turns inside local loop consume message slots quickly.
- Repeated discovery steps (`agent.skills`, docs reads) displace user imperative.
- Prior status persistence previously polluted `thread_history` (now mitigated by `PERSIST_STATUS_MESSAGES=false`).
- Multi-step free-form workflows are less stable than one-shot deterministic tools.

## 13) Endpoints Reference (Agentic-critical)

- `POST /chat/completions`
- `POST /internal/tool`
- `GET /internal/tools`
- `POST /agent/spawn`
- `GET /agent/runs/:id/thread`
- `POST /api/newproject`
- `GET /api/activity`
- `GET /api/overview`
- `GET /api/debug/last-prompt?thread_id=...`
- `GET/POST /api/identity`
- `GET/POST /api/config`

## 14) Key Env Knobs

- `MAX_AGENTIC_STEPS` (server loop bound)
- `MAX_CONTEXT_MESSAGES` (server outbound context)
- `MAX_TOOL_RESULT_CHARS` (tool result clamp)
- `MAX_IDENTITY_CHARS` (identity clamp)
- `PERSIST_STATUS_MESSAGES` (status persistence in thread history)
- `HAIMAKER_TIMEOUT_MS`
- `HAIMAKER_MAX_RETRIES`
- `HAIMAKER_MAX_TOKENS`
- `SUBAGENT_MAX_ITERATIONS`
- `SUBAGENT_MAX_CONTEXT_MESSAGES`
- `SUBAGENT_MAX_TOOL_RESULT_CHARS`
- `TMP_RETENTION_HOURS`
- `TMP_CLEANUP_INTERVAL_MS`

## 15) Practical "copy-compare" checklist for next app

When comparing with a system that feels better, diff these first:

1. Prompt assembly:
   - How big is system prompt?
   - Is it rebuilt every turn?
   - Are there hidden extra system messages?

2. Context policy:
   - Message count vs token-based truncation
   - Are tool outputs summarized before re-injection?

3. Loop controller:
   - Is there deterministic execution mode for common tasks?
   - How are retries classified (transient vs hard errors)?

4. Tool architecture:
   - Generic `http.api` chains vs purpose-built tools (`ticktick.sync` style)
   - Validation and schema enforcement at tool boundaries

5. UI-thread sync:
   - Does UI poll full history or incremental deltas?
   - Are status messages polluting model memory?

6. Observability:
   - Can you inspect exact outbound prompt payload (this app now can)?
   - Can you correlate run/thread/tool timeline quickly?

7. Session reset:
   - Is there a true new-project context flush?
   - Are stale announcements/history still attached after reset?

---

If you want, the next step is I can produce a side-by-side audit template (`Current BeastClaw` vs `Reference App`) with weighted scoring so we can copy only the highest-impact flow changes.

## 16) Optimization-Only Gameplan (No Security Scope)

This plan focuses only on speed, reliability of task completion, and smoother UX.
It intentionally excludes auth/security hardening.

### Phase 1: Context Efficiency (Highest Impact)

Goal: stop losing user intent while reducing token waste.

1. Switch from message-count clamping to token-budget clamping
   - Replace fixed `MAX_CONTEXT_MESSAGES` windows with token-aware truncation.
   - Keep immutable priority blocks:
     - latest user imperative
     - latest assistant plan/commitment
     - latest tool result summary (not full raw payload)
   - Expected gain:
     - fewer "forgot task" failures
     - lower prompt bloat on long threads

2. Add rolling thread summary memory
   - Maintain a compact "working summary" row per `thread_id` in DB.
   - Refresh summary every N turns or when token budget is pressured.
   - Inject summary ahead of recent turns in outbound context.
   - Expected gain:
     - stable continuity across longer sessions without replaying full history

3. Tool result compression before reinjection
   - Add per-tool summarizers (or generic truncation+key extraction) before appending `[TOOL RESULT]`.
   - Keep structured highlights only:
     - status
     - key IDs
     - counts
     - next-action-relevant fields
   - Expected gain:
     - more loop headroom for reasoning turns

### Phase 2: Loop Determinism and Latency

Goal: reduce unnecessary turns and improve completion reliability.

1. Introduce "deterministic task lanes"
   - For repeatable workflows (sync, lookup, CRUD), route to direct tool pipelines.
   - Only use free-form loop when task classifier marks "open reasoning needed".
   - Expected gain:
     - fewer loop retries
     - faster median completion time

2. Adaptive `MAX_AGENTIC_STEPS`
   - Dynamic step cap by task complexity and elapsed time.
   - Early stop when no net-new intent or repeated tool patterns detected.
   - Expected gain:
     - less thrashing
     - predictable response latency

3. Parse/repair once, not repeatedly
   - Cache recent tool-call repair hints and apply deterministic fix pass before re-prompt.
   - Expected gain:
     - fewer corrective loops
     - better first-pass tool execution

### Phase 3: Subagent Throughput

Goal: make spawned runs faster and cheaper without reducing quality.

1. Pre-flight context pack for subagents
   - Pass concise task packet:
     - objective
     - constraints
     - done criteria
     - relevant prior outputs
   - Avoid long raw transcript handoff.

2. Shared artifact primitives
   - Standardize artifact skeletons (`report`, `checklist`, `diff-summary`) so subagents output structured markdown faster.

3. Subagent loop guardrails for repetition
   - Detect repeating tool invocations with same args and force branch/stop decision.
   - Expected gain:
     - less wasted iteration budget

### Phase 4: UI Responsiveness and Clarity

Goal: dashboard feels immediate and less noisy.

1. Consolidate polling into a single incremental feed
   - Replace multiple 2s/3s pollers with one timeline endpoint carrying:
     - activity
     - thread deltas
     - overview deltas
   - Expected gain:
     - less client/server chatter
     - fewer race-condition render artifacts

2. Optimistic turn rendering with reconciliation
   - Render assistant "in progress" states immediately, then reconcile final text.
   - Keep status/progress in a separate visual lane from chat transcript.

3. Thread hydration on demand
   - Load recent window first, fetch older slices only on scroll.
   - Expected gain:
     - faster initial load on long-lived threads

### Phase 5: Observability for Optimization Decisions

Goal: measure before tuning further.

1. Add per-turn metrics table
   - Capture:
     - prompt tokens (est/actual if available)
     - completion tokens
     - loop count
     - tool count
     - wall time
     - outcome label (`completed`, `max_steps`, `tool_error`, `abandoned`)

2. Add 3 benchmark tasks and track weekly
   - One deterministic sync task
   - One data extraction/report task
   - One multi-step planning/execution task
   - Score:
     - completion rate
     - median latency
     - turns-to-complete

## 17) Implementation Order (Practical)

1. Token-budget context + rolling summary + tool result compression
2. Deterministic lanes + adaptive loop cap
3. Unified polling feed + UI status lane split
4. Subagent repetition guardrails + pre-flight context pack
5. Metrics table + benchmark harness

## 18) Definition of Done for "Optimum Workflow" Milestone

- Task-forgetting incidents are materially reduced on long threads.
- Median turns per successful task decreases.
- Median wall-clock completion time decreases.
- Tool-call recovery loops decrease.
- UI remains responsive during long-running agentic tasks.
