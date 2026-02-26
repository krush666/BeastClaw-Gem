# BeastClaw

Lightweight, autonomous, and aggressively powerful agentic framework for multi-channel AI orchestration.

Built on Node.js 22 + TypeScript, powered by Haimaker.ai (or any OpenAI-compatible provider), and integrated with Discord and Telegram. BeastClaw is designed for developers who want a local, self-hosted, un-neutered AI that can actually do things without constantly asking for permission.

---

## Key Capabilities

BeastClaw operates on a "Beast-Spawn" model. You give it a task, and it spawns a background Node.js child process that runs an autonomous agentic loop until the task is complete.

- Multi-Step Agentic Loop: The primary dashboard chat supports a multi-pass technical loop. The AI can call tools (like web search), read the results, and continue thinking autonomously until it has a final answer.
- Fully Autonomous Beast-Spawn: Background sub-agents think, call tools, evaluate results, and loop up to 15 times per task, culminating in a generated Markdown artifact.
- Web GUI Dashboard: A sleek, premium dark-mode web dashboard running locally. Monitor health, edit .env configs live, and chat directly with the tool-aware gateway.
- 30+ Native Tools Built-In: The AI has direct access to a comprehensive tool registry covering the Filesystem, Shell, HTTP, SMTP, Browser Engine, and Cron scheduling.
- Zero-Dependency DB: Uses sql.js (Pure JavaScript SQLite) for state, runs, and thread memory. No native gyp compilations required.

---

## The Tool Arsenal

BeastClaw does not require confirmation gates. When you spawn an agent, it is assumed you want it to succeed. The agent has raw access to:

1. Filesystem (fs.*): Read, write, append, delete, list, move, copy, make directories, and find files.
2. Shell (shell.*): Unrestricted shell execution (shell.exec, npm, git). It runs bash on Linux and powershell on Windows.
3. Cron Scheduler (cron.*): The AI can schedule its own recurring background tasks using standard cron syntax. Persists across server restarts.
4. Email (email.*): Direct SMTP integration via Nodemailer. The AI can send plain text, HTML, or full artifact reports autonomously.
5. HTTP/Webhooks (http.*): Full proxy-free requests (GET, POST, PUT, DELETE) for hitting APIs, scraping, or pushing to Slack/Discord webhooks.
6. Browser Engine (browser.*): Playwright-powered headless Chromium for rendering JavaScript-heavy sites, taking full-page screenshots, and performing SEO research scans.

---

## Skills: How They Work

Skills in BeastClaw are self-contained capabilities that the agent can spawn. Instead of loading massive monolithic codebases into the LLM context limits, BeastClaw uses isolated runners.

- The Spawn Runner (skills/spawn/spawn_runner.js): When you issue a task, the Gateway spins up a dedicated child_process.
- State and Identity Injection: The runner is injected with its environment variables and reads the workspace/identity.md file to assume its assigned persona (e.g., "Cypher") before starting.
- The Loop: The runner fetches the TOOL_MANIFEST from the Gateway, prompts the AI, executes requested <tool_call> JSON blocks against the Gateway HTTP interface, and feeds the [TOOL RESULT] back to the AI.
- Completion: Once the AI finishes, it outputs an <artifact>, which the runner saves to disk and announces back to the Gateway.

---

## Memory and Identity System

BeastClaw features a persistent identity and short-term memory system:

- Core Identity (workspace/identity.md): The AI's persona, background info, and operating directives. This is injected into every Gateway chat and background Beast-Spawn loop.
- Short-Term Memory (workspace/memory.md): Because the AI has full filesystem access natively, it is instructed that it can autonomously read/write to memory files to maintain context across multi-day tasks.

---

## Security and Confinement

While BeastClaw is designed to be powerful, it implements strict boundaries to keep your host machine safe:

- The Workspace Jail: All filesystem operations (fs-tool.ts) enforce a strict path-resolution check. If the AI attempts to read or write a file outside of ./workspace, the operation instantly throws an escape violation error.
- Shell CWD Enforcement: All shell.exec commands are strictly bound to the WORKSPACE_PATH. It cannot execute commands outside of the designated working directory.
- Isolated Sub-Processes: Every agent run happens in an isolated child process using Node's child_process.spawn. If a run goes rogue or hangs, it can be killed individually (DELETE /agent/runs/:id) without affecting the main Gateway.
- Local Token Auth: All internal Gateway API and Tool endpoints require the BEASTCLAW_TOKEN bearer token defined in your .env.

---

## Backwards Compatibility

BeastClaw is designed with provider flexibility in mind:

- OpenAI Structure: The entire Gateway, Tool calling schema, and Haimaker AI provider use the ubiquitous OpenAI chat/completions JSON schema. You can easily swap Haimaker for OpenAI, Anthropic (via OpenRouter), or local models via LMStudio/Ollama simply by changing the AI_BASE_URL in the .env.
- File Persistence: Database states (beastclaw.db) and Cron jobs (workspace/cron-jobs.json) are stored as flat files. Moving the application involves just copying the folder.

---

## Dashboard and Interface

URL: http://127.0.0.1:18789/

The built-in Web GUI offers a sleek, premium dark-mode command center:

- Overview Command Center: A live-polling dashboard showing Node.js system vitals (RSS and Heap memory), active/loaded skills, and a real-time monitor of all background Beast-Spawn agents.
- The Kill Switch: Instantly terminate any rogue or stuck AI background task directly from the active agents table.
- Live Chat: Direct connection to the active AI provider in a Discord-like UI.
- Identity Editor: Live-edit the bot's workspace/identity.md persona directly in the browser.
- Config Editor: Live-edit your .env configuration securely within a syntax-highlighted browser terminal.

---

## Quick Start

### 1. Install Dependencies

```bash
npm install
npm run build
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env or use the Web Dashboard to insert your API keys
```

### 3. Start the Gateway

```bash
npm run dev
```

Access the Dashboard at http://127.0.0.1:18789/

### 4. Start the Channels (Optional - Discord/Telegram)

```bash
npm run dev:gateway
```

---

## REST API Command Reference

| Method | Endpoint | Description |
|---|---|---|
| POST | /agent/spawn | Launch an autonomous background task |
| GET | /agent/runs | List recent tasks/spawns |
| GET | /agent/runs/:id | Check specific run status |
| GET | /agent/runs/:id/thread | View the live thought/tool loop of an agent |
| DELETE | /agent/runs/:id | Kill a stuck or rogue agent process |
| GET | /api/status | Server health and active process count |

---

## Recent Updates (v0.1.5)

Today's refinements focus on dashboard persistence, real-time transparency, and output cleanliness:

- Multi-Step Agentic Loop: The dashboard's primary chat supports a multi-pass technical loop. The AI can execute tools (like browser.search), inspect the output, and continue thinking autonomously to provide a comprehensive answer.
- Browser Engine Toolset: Integrated a Playwright-powered headless Chromium browser (browser.*), enabling sub-agents to scrape JavaScript-heavy sites, take screenshots, and perform SEO research.
- Chat History Persistence: The dashboard now uses a stable thread_id and polls the SQLite database on startup, ensuring your chat history survives page refreshes.
- Live Log Streamer: Added a dedicated log viewer to the Overview tab. Click any active or recent run to see its full, raw [RUNNER] process in real-time.
- Artifact-First Reporting: Sub-agents now automatically extract and display their final work (code, poems, results) in the chat while hiding internal loop noise and technical tags.
- Robust Command Parsing: Hardened the /spawn parser to be case-insensitive and handle complex task strings (quoted or unquoted) more reliably.
- Dual-Interception Bug Fix: Implemented X-Beast-Agent header routing to prevent the Gateway from double-executing tool calls originated by sub-agents.
- UI Containment: Improved CSS grid layouts and text-wrapping to ensure long technical outputs or large code blocks do not break the dashboard layout.

---

## Phases Roadmap

- Phase 1 - Core Architecture (Gateway + SQLite + Provider configs)
- Phase 2 - Beast-Spawn Engine (Non-blocking self-looping agents)
- Phase 3 - Tool Arsenal and GUI (27 Tools + Sleek Web Dashboard)
- Phase 4 - Channel Integration (Discord / Telegram Bots)
- Phase 5 - SEO Beast Mode (Astro JSON-LD + GEO-SERP Tools)
