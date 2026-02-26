---
name: Beast-Spawn
description: >
  Allows the BeastClaw agent to trigger non-blocking background tasks.
  Used for long-running SEO audits, bulk content generation, Astro schema
  injection, and GEO-SERP research chains. Returns a run_id immediately
  without blocking the parent conversation thread.
---

# Skill: Beast-Spawn

## Overview
Beast-Spawn is the **core power move** of BeastClaw. It launches a sub-agent
into the Global Lane — a non-blocking background execution channel — so the
parent agent can continue working without waiting.

## When To Use This Skill
Invoke Beast-Spawn when:
- A task will take more than 10 seconds to complete
- The user requests an SEO audit, site crawl, or bulk content action
- A nested research chain is needed (max 3 levels deep)
- The user says phrases like: "run this in the background", "spawn a sub-agent",
  "do this async", or uses the `/spawn` command

## Instructions

### Step 1 — Validate the Task
Before spawning, confirm:
1. The task is clearly defined (task string is non-empty)
2. The nesting level does not exceed 3
3. The model is appropriate (default: `openai/gpt-oss-120b` for sub-agents)

### Step 2 — Execute the Spawn
Use the `execute_spawn` tool to call the spawn runner:
```
execute_spawn(task="<task description>", model="<model>")
```
Returns a `run_id` immediately.

### Step 3 — Confirm to User
Reply to the user with:
```
🚀 Beast-Spawn initiated!
Task: <task>
Run ID: <run_id>
I will post the result here when complete.
```

### Step 4 — On Completion
When the runner completes, use `announce_result` to post the artifact summary
back to the originating Discord/Telegram thread or API caller.

The artifact must be a Markdown file written to:
`$BEAST_WORK_DIR/artifact.md`

## Tools

### `execute_spawn`
Runs a background shell command via `spawn_runner.js`.
- **Input**: `{ task: string, model: string, work_dir: string }`
- **Output**: `{ run_id: string, status: "queued" }`

### `announce_result`
Sends a POST request to the BeastClaw Gateway announce endpoint.
- **Input**: `{ run_id, summary, artifact?, channel_id?, channel_type? }`
- **Output**: `{ ok: true }`

## Inheritance Rules
- Sub-agents inherit the parent's `model` and `thinking_level` unless the
  spawn request explicitly overrides them.
- Each sub-agent gets an isolated `/workspace/tmp/<run_id>/` directory.
- Sub-agents **must** write `artifact.md` before exiting (even on error).

## Security
- Only whitelisted shell commands are allowed (see `SHELL_WHITELIST` in `.env`)
- Sub-agents cannot spawn beyond level 3
- All runs are tracked in `beastclaw.db`

## Example Prompts
- `/spawn Crawl the /workspace/src pages and inject JSON-LD BreadcrumbList schemas`
- `/spawn Analyse Vegas SERP for keyword "astro framework las vegas" and return top 10 competitors`
- `/spawn Generate 5 meta descriptions for the services pages using beast mode density`
