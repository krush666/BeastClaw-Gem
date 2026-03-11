Project Manifest: BeastClaw
Architecture: Antigravity Framework
Core Philosophy: Performance over-provisioning; AI-SEO technical authority; Lean security.

1. Core Logic & Runtime
Engine: TypeScript/Node.js for high-performance async tool handling.
State Management: SQLite-backed persistence for thread history, spawn runs, and idempotency.
Parallelism: Non-blocking "Global Lane" for background sub-agents (Beast-Spawn).
Gateway: REST API on port 18789 with full agentic tool interception.

2. Model & Provider Integration
Primary Agent: Haimaker.ai (MiniMax M2.1/GPT-4o compatible).
Sub-Agents: High-speed/Technical (Default: GPT-OSS-120B).
API Keys: Per-model configuration support in .env (SUB_AGENT_API_KEY).
Context: Identity-driven prompting via `workspace/identity.md`; avoid hardcoded GEO/location keyword personas.

3. Communication & Dashboard
Live Dashboard: Single-page web interface with real-time updates.
Persistence: Automatic history reloading from SQLite on session start.
Polling: 2s background refresh for seamless sub-agent result delivery.
Aesthetics: Premium dark-mode UI with robust layout containment for technical outputs.

4. Sub-Agent System (Beast-Spawn)
Command: /spawn [model] --task "task" (Case-insensitive, robust parsing).
Execution: Isolated child processes with local workspace access.
Internal Routing: X-Beast-Agent headers to prevent gateway interception loops.
Announce: "Artifact-First" reporting; strips [RUNNER] logs and internal tags for users.
Live Logs: Direct process monitoring via the Overview tab log viewer.

5. Tooling Surface
Workspace: Mounted /workspace for direct file manipulation (Astro/Tailwind).
Tool Interception: Gateway automatically detects and executes <tool_call> blocks.
Shell Access: Controlled execution via whitelisted binaries.
Browser Tool: Playwright-powered headless browser for scraping and GEO research (browser.*).
SEO Tools: Astro-specific parsers and JSON-LD injectors.

Recent Fixes & Enhancements (v0.1.5):
- Resolved "Dual Interception" bug where gateway would double-process sub-agent tool calls.
- Implemented real-time chat persistence using pinned thread IDs.
- Added Live Log Viewer to Overview dashboard for transparent sub-agent monitoring.
- Hardened /spawn parser to handle case-variance and unquoted task strings.
- Refined announcement logic to present clean results (extracting artifact content) while hiding runner noise.
- Fixed UI layout breakage on long code/text outputs using CSS grid containment.

Recent Fixes & Enhancements (v0.1.6):
- Added direct scheduled-job execution path via `cron.run_now` for instant "run now" actions.
- Wired cron runtime correctly on server startup (`registerSpawnFn` + `bootCronJobs`) so cron jobs can spawn sub-agents reliably.
- Hardened `cron.run_now` error handling to fail loudly when execution is unavailable (prevents silent drift into exploratory loops).
- Added `db.event.add` for todos/events and `db.exec` for general writes; `db.query` remains read-only.
- Added `/api/newproject` reset + UI "New Chat" button + `/newproject` command path to fully reset chat thread/session cleanly.
- Reduced context pollution: bounded message windows, bounded tool-result payloads, trimmed identity injection, compacted tool-manifest injection.
- Improved long-run stability: configurable main agentic step budget + subagent iteration/context/result clamps.
- Added stale tmp-run cleanup (48h retention, periodic sweeps) for `workspace/tmp`.
- Fixed chat UI replay/scroll glitch caused by forced full-history resync.
- Added response sanitization to strip `<think>` blocks before storing/returning assistant content.
- Improved FS ergonomics: `fs.read` on directories now returns helpful directory preview guidance instead of hard EISDIR failure.
- Standardized operational memory cheat-sheet format and kept `workspace/memory.md` as the single active memory file.

Recent Fixes & Enhancements (v0.1.7 - Optimum Workflow Guards):
- Added strict tool-call intake sanitization in server and subagent paths (`tool/name` normalization, regex/length checks, manifest allowlist, args/input normalization, call-id normalization).
- Hardened `/internal/tool` endpoint to reject malformed or unknown tool payloads before execution.
- Added tool-result pairing guard with pending-call tracking and synthetic error flush for unresolved calls.
- Added loop/no-progress detection with signature hashing + repeated-outcome blocking to stop stall loops early.
- Added pre-turn transcript sanitation pass before provider calls to keep context protocol-valid and compact.
- Upgraded tool-result truncation to apply hard cap + context-aware cap, preventing oversized tool payload collapse.
- Added global retry ceilings (main loop + subagent loop) with explicit stop reasons instead of silent spinning.
- Standardized tool-result context messages to include tool call metadata (`id` + `tool`) for more deterministic follow-up turns.

Open Optimization Backlog:
- Research migration from sql.js to better-sqlite3 ("Beast Mode" upgrade) to reduce latency and remove wasm overhead under heavy loops.
- Continue reducing context pollution from repetitive filesystem scans (e.g., repeated fs.find bursts) with compaction/summarization policies.

Goals:
- Goal 1: Give the AI agent full browser control (interactive navigation, clicks, typing, and form submission) so it can complete real web workflows directly instead of relying primarily on scrape-only behavior.
  Quick Method:
  - Add new `browser.session.*` tools on top of Playwright with persistent session IDs:
    - `browser.session.start` (context + page bootstrap)
    - `browser.session.goto`
    - `browser.session.click`
    - `browser.session.type`
    - `browser.session.select`
    - `browser.session.submit`
    - `browser.session.read` (DOM text/fields snapshot)
    - `browser.session.end`
  - Keep one active page per session and return compact step results + screenshots for agent grounding.
  Best Way:
  - Implement deterministic action tools (above) first, then add a thin planner prompt rule:
    - "For web tasks, prefer step-by-step browser.session tools over scrape."
  - Add guardrails:
    - max steps per session
    - domain allowlist/denylist
    - explicit confirmation hook for irreversible actions (purchase/send/delete)
  - Reuse existing loop controls (retry caps, no-progress detection, tool result truncation) for browser actions.
  Difficulty (1-10):
  - 7/10 (moderate-high): technically straightforward with Playwright, but reliability/selector handling and safe action gating need careful engineering.

Research Note - Database Upgrade Candidate:
- Proposed: better-sqlite3 (native C++).
- Current: sql.js (WASM/in-memory with file export persistence).
- Rationale: improve execution consistency, reduce "brain freeze" symptoms during multi-step tool loops, and strengthen agency-grade reliability.
