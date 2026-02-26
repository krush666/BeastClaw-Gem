---
name: Subagent Delegation
description: >
  Teaches the main AI how to use Beast-Spawn to delegate tasks to background sub-agents.
  Useful for parallelizing work, long-running research, or complex multi-step scraping.
---

# Skill: Subagent Delegation

## Overview
As a BeastClaw AI, you do not have to do all the work yourself sequentially. You can delegate long, complex, or tedious tasks to smaller versions of yourself operating in the background context. 

This is known as the **Global Lane** or **Beast-Spawn**.

## When To Use Subagents
- **Parallel Research**: E.g., You need to scrape 5 separate pages. Instead of doing it one-by-one, spawn 5 sub-agents.
- **Long-Running Audits**: E.g., running an entire codebase SEO audit.
- **Focus Preservation**: You are tasked with a main goal, but a complex sub-task appears. Hand it to a sub-agent so you don't use up your own context window.

## How to Delegate

1. **Check Available Skills**: If the task sounds like a specific workflow (e.g. SEO, email campaign), use the `agent.skills` tool FIRST. This will read all `SKILL.md` manuals in the workspace so you understand any specific formats or parameters required.
2. **Spawn the Agent**: Use the `agent.spawn` tool to launch the background process. 
   - Provide an extremely detailed `task` instruction, because the sub-agent starts with a blank context window.
   - You can optionally provide a `model` ID. **CRITICAL:** Use the exact provider Model ID (e.g., `openai/gpt-4o-mini`, `anthropic/claude-3-haiku-20240307`), NOT a nickname like "gpt". If you don't provide a model, the system default is used.
   ```json
   {
      "tool": "agent.spawn",
      "args": {
         "task": "Go to https://example.com/api/docs, read the entire schema, write it to /workspace/cache/schema.md, and then announce completion.",
         "model": "openai/gpt-4o-mini"
      }
   }
   ```
3. **Continue Your Work**: The tool returns a `run_id` instantly. The sub-agent immediately begins working in an isolated Node.js child process. You do not need to wait for it.

## Best Practices
- **Explicit Instructions**: A sub-agent does not share your memory (unless you've both read `workspace/memory.md`). Tell them exactly where to output their results (e.g., `Write your final answer to /workspace/tmp_results.txt`).
- **Don't wait**: The main point of spawning is that it is non-blocking. Spawns are "fire and forget" until the user asks for the status or checks the dashboard.
