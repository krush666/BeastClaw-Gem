# Optimum Workflow

This is a minimal-change workflow BeastClaw can adopt to improve agentic reliability (stall prevention, tool parsing stability, and prompt-drift control) using proven OpenClaw patterns.

## Objective

- Keep BeastClaw architecture intact.
- Add guard rails around the existing loop, tool parser, and transcript persistence.
- Prioritize deterministic behavior over free-form multi-step retries.

## Core Workflow (Drop-In)

1. Normalize and validate tool calls before execution.
2. Execute tools behind loop-detection guards.
3. Persist tool results with strict pairing and size limits.
4. Re-sanitize context before every model turn.
5. Compact/truncate tool-heavy history when context pressure rises.
6. Exit loops early on no-progress patterns with explicit failure guidance.

## Implementation Pattern (Minimal Surface Change)

### A) Tool-Call Intake Guard

Add a single pre-execution sanitizer in BeastClaw's existing tool loop:

- Reject tool calls missing `id`, `name`, or `input/arguments`.
- Trim whitespace from tool names (`" read"` -> `"read"`).
- Enforce name regex and length limits (OpenClaw uses `^[A-Za-z0-9_-]+$`, max 64 chars).
- Optionally allowlist names from your tool manifest.

Why: prevents malformed calls from poisoning loop state.

Reference patterns:

- `src/agents/session-transcript-repair.ts`
- `src/agents/tool-call-id.ts`

### B) Tool Result Pairing Guard (Critical)

Wrap BeastClaw transcript persistence with a pending map:

- On assistant tool call: track `toolCallId -> toolName`.
- On tool result: clear matching pending id.
- Before any non-tool message, flush unresolved pending calls with synthetic error tool results.
- Never synthesize for aborted/errored incomplete tool-call turns.

Why: fixes orphan tool-result state and prevents provider/tool protocol deadlocks.

Reference pattern:

- `src/agents/session-tool-result-guard.ts`

### C) Tool-Result Size Guard

Before writing or re-injecting tool results:

- Apply hard per-result cap (OpenClaw uses `HARD_MAX_TOOL_RESULT_CHARS`).
- Apply context-aware cap (single tool result <= fraction of context window).
- If still oversized overall, replace oldest tool results with compact placeholders.

Why: prevents one large tool output from collapsing agent memory and causing drift/loops.

Reference patterns:

- `src/agents/pi-embedded-runner/tool-result-truncation.ts`
- `src/agents/pi-embedded-runner/tool-result-context-guard.ts`

### D) Loop Detection with Outcome Hashing

Add a lightweight detector around `runTool`:

- Record `(toolName, normalizedArgsHash, toolCallId)` before execution.
- Record outcome hash after execution (result/error hash).
- Detect:
  - Generic identical repeats.
  - Polling with no progress.
  - Ping-pong alternation between two repeating signatures.
  - Global circuit-breaker threshold.
- Warning level: inject "stop retrying, report failure".
- Critical level: block tool execution and terminate loop with explicit reason.

Why: directly addresses stall-out behavior.

Reference patterns:

- `src/agents/tool-loop-detection.ts`
- `src/agents/pi-tools.before-tool-call.ts`

### E) Pre-Turn Transcript Sanitation

Before every provider call, sanitize current context:

- Repair tool-call/tool-result ordering.
- Drop malformed tool calls.
- Strip verbose tool-result metadata/details.
- Re-run pairing repair after history truncation.

Why: keeps model-facing transcript valid and stable across long loops.

Reference patterns:

- `src/agents/pi-embedded-runner/google.ts` (`sanitizeSessionHistory`)
- `src/agents/session-transcript-repair.ts`

### F) Retry/Compaction Safety Limits

Add hard bounds around agent retries:

- Max total retry iterations across all retry branches (not only step count).
- Compaction timeout guard (OpenClaw wraps compaction in a timeout).
- If compaction and truncation cannot recover context overflow, fail fast with actionable message.

Why: prevents "silent spinning" on overflow/retry cycles.

Reference patterns:

- `src/agents/pi-embedded-runner/run.ts`
- `src/agents/pi-embedded-runner/compaction-safety-timeout.ts`

## Prompt-Drift Control Rules

1. Keep a short immutable instruction nucleus.
2. Keep a "task anchor" message that is re-inserted every loop iteration.
3. Do not persist status/progress chatter into model context.
4. Prefer deterministic one-shot domain tools for common workflows.
5. On repeated no-progress tool loops, force summarize-and-exit, not another retry.

## Minimal BeastClaw Delta (Suggested Patch Order)

1. Add `sanitizeToolCallInputs` equivalent into current parser path.
2. Add persistence wrapper like `installSessionToolResultGuard`.
3. Add tool-result truncation before storage + before LLM turn assembly.
4. Add loop-detection wrapper around `runTool`.
5. Add context preflight sanitation right before provider call.
6. Add global retry ceiling + compaction timeout.

## Acceptance Criteria

- Malformed tool calls no longer enter execution path.
- No orphaned tool results in persisted session history.
- Repeated identical no-progress calls trigger warning then hard stop.
- Large tool output no longer causes context collapse.
- Agent exits with explicit failure reason instead of stalling.
- Multi-step tasks remain stable for >= 2x current average loop length.

## Immediate Next Test Plan

1. Reproduce a known BeastClaw stall trace and verify loop detector blocks it.
2. Inject malformed tool call JSON and verify sanitizer drops/repairs it.
3. Simulate oversized tool output and verify truncation/placeholder compaction.
4. Run a long task and verify task anchor remains in effective prompt payload.
