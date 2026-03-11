import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { initDB, getRun, listRuns, getThread, getThreadSince, setIdempotencyKey, getIdempotencyKey, appendMessage, addDocument, clearThread } from './db';
import { spawnTask, getActiveCount, killRun, cleanupStaleTmpRuns } from './spawner';
import { haimakerChat, testHaimakerConnection, HAIMAKER_CONFIG, ChatMessage } from './haimaker';
import { geminiChat, testGeminiConnection, GEMINI_CONFIG } from './gemini';
import { providerManager, getActiveProvider, getAvailableProviders, testProvider, getHealthSummary, chat as providerChat, subAgentChat as providerSubAgentChat } from './provider-manager';
import { runTool, TOOL_MANIFEST } from './tool-runner';
import { bootCronJobs, registerSpawnFn } from './tools/cron-tool';

dotenv.config();

const app = express();
const PORT = parseInt(process.env.PORT ?? '18789', 10);
const BEASTCLAW_TOKEN = process.env.BEASTCLAW_TOKEN ?? '';
const OVERVIEW_VERBOSE_LOGS = (process.env.OVERVIEW_VERBOSE_LOGS ?? 'false').toLowerCase() === 'true';
const MAX_AGENTIC_STEPS = Math.max(3, parseInt(process.env.MAX_AGENTIC_STEPS ?? '8', 10));
const TMP_CLEANUP_INTERVAL_MS = Math.max(
    60_000,
    parseInt(process.env.TMP_CLEANUP_INTERVAL_MS ?? String(60 * 60 * 1000), 10)
);
const MAX_CONTEXT_MESSAGES = Math.max(3, parseInt(process.env.MAX_CONTEXT_MESSAGES ?? '8', 10));
const MAX_TOOL_RESULT_CHARS = Math.max(800, parseInt(process.env.MAX_TOOL_RESULT_CHARS ?? '3000', 10));
const MAX_IDENTITY_CHARS = Math.max(200, parseInt(process.env.MAX_IDENTITY_CHARS ?? '1200', 10));
const PERSIST_STATUS_MESSAGES = (process.env.PERSIST_STATUS_MESSAGES ?? 'false').toLowerCase() === 'true';
const MAX_TOTAL_RETRIES = Math.max(2, parseInt(process.env.MAX_TOTAL_RETRIES ?? '6', 10));
const CONTEXT_SANITIZE_TIMEOUT_MS = Math.max(50, parseInt(process.env.CONTEXT_SANITIZE_TIMEOUT_MS ?? '250', 10));
const TOOL_LOOP_WARN_REPEATS = Math.max(2, parseInt(process.env.TOOL_LOOP_WARN_REPEATS ?? '3', 10));
const TOOL_LOOP_BLOCK_REPEATS = Math.max(TOOL_LOOP_WARN_REPEATS + 1, parseInt(process.env.TOOL_LOOP_BLOCK_REPEATS ?? '4', 10));

// Global Activity Pulse
let currentActivity: {
    status: 'idle' | 'thinking' | 'running_tool';
    tool?: string;
    thread_id?: string;
    started_at?: number;
} = { status: 'idle' };

const lastPromptByThread = new Map<string, {
    updated_at: string;
    model: string;
    loop: number;
    messages: ChatMessage[];
}>();

function setActivity(status: 'idle' | 'thinking' | 'running_tool', tool?: string, thread_id?: string) {
    currentActivity = {
        status,
        tool,
        thread_id,
        started_at: status === 'idle' ? undefined : Date.now()
    };
    if (status !== 'idle') {
        console.log(`[PULSE] ${status}${tool ? ': ' + tool : ''} ${thread_id ? '(' + thread_id.slice(0, 8) + ')' : ''}`);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Middleware & Static Files
// ─────────────────────────────────────────────────────────────────────────────

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Serve the BeastClaw Dashboard
app.use(express.static(path.join(process.cwd(), 'public')));

/** Simple bearer token authentication */
function authMiddleware(req: Request, res: Response, next: NextFunction): void {
    const authHeader = req.headers['authorization'] ?? '';
    const token = authHeader.replace('Bearer ', '').trim();

    if (!BEASTCLAW_TOKEN || token === BEASTCLAW_TOKEN) {
        next();
        return;
    }
    res.status(401).json({ error: 'Unauthorized. Invalid BeastClaw token.' });
}

// ─────────────────────────────────────────────────────────────────────────────
// Health
// ─────────────────────────────────────────────────────────────────────────────

app.get('/api/status', (_req, res) => {
    res.json({
        name: 'BeastClaw Gateway',
        version: '0.1.0',
        status: 'online',
        active_runs: getActiveCount(),
        timestamp: new Date().toISOString(),
    });
});

app.get('/api/activity', authMiddleware, (_req, res) => {
    res.json(currentActivity);
});

app.get('/api/debug/last-prompt', authMiddleware, (req: Request, res: Response): void => {
    const threadId = String(req.query['thread_id'] ?? 'beast-dashboard');
    const payload = lastPromptByThread.get(threadId);
    if (!payload) {
        res.status(404).json({ error: `No captured prompt for thread_id=${threadId}` });
        return;
    }
    res.json({ thread_id: threadId, ...payload });
});

app.get('/health', (_req, res) => {
    res.json({ status: 'ok', active: getActiveCount() });
});

// ── Utils ────────────────────────────────────────────────────────────────────
function cleanJson(str: string): string {
    // 1. Strip Markdown code blocks and trim
    let cleaned = str.replace(/```json\s*|```\s*/gi, '').trim();
    // 2. Extract only the portion from first { to last }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        return cleaned.substring(firstBrace, lastBrace + 1);
    }
    return cleaned;
}

function looksLikeFakeToolCall(content: string): boolean {
    const patterns = [
        /\{\s*"tool":\s*"/i,        // Raw JSON { "tool": "
        /<tool_call>\s*\{/i,       // Incomplete or broken <tool_call>
    ];
    return patterns.some(p => p.test(content));
}

function maybeAppendStatusMessage(thread_id: string, content: string, model: string): void {
    if (!PERSIST_STATUS_MESSAGES) return;
    appendMessage({ thread_id, role: 'assistant', content, model });
}

function parseToolCallJson(raw: string): { ok: true; data: any } | { ok: false; error: string } {
    const cleaned = cleanJson(raw)
        .replace(/\u201c|\u201d/g, '"')
        .replace(/\u2018|\u2019/g, "'");
    try {
        const parsed = JSON.parse(cleaned) as unknown;
        return sanitizeToolCallInput(parsed);
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `Invalid tool JSON: ${msg}` };
    }
}

type SanitizedToolCall = {
    id: string;
    tool: string;
    args: Record<string, unknown>;
};

function sanitizeToolCallInput(raw: unknown): { ok: true; data: SanitizedToolCall } | { ok: false; error: string } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, error: 'Tool call must be a JSON object.' };
    }

    const payload = raw as Record<string, unknown>;
    const rawName = String(payload.tool ?? payload.name ?? '').trim();
    if (!rawName) {
        return { ok: false, error: 'Tool call is missing `tool`/`name`.' };
    }
    if (rawName.length > 64) {
        return { ok: false, error: 'Tool name exceeds 64 characters.' };
    }
    if (!/^[A-Za-z0-9_.-]+$/.test(rawName)) {
        return { ok: false, error: 'Tool name contains invalid characters.' };
    }
    if (!Object.prototype.hasOwnProperty.call(TOOL_MANIFEST, rawName)) {
        return { ok: false, error: `Unknown tool: ${rawName}` };
    }

    const hasArgsField = Object.prototype.hasOwnProperty.call(payload, 'args')
        || Object.prototype.hasOwnProperty.call(payload, 'arguments')
        || Object.prototype.hasOwnProperty.call(payload, 'input');
    if (!hasArgsField) {
        return { ok: false, error: 'Tool call is missing `args`/`arguments`/`input`.' };
    }

    const rawArgs = payload.args ?? payload.arguments ?? payload.input ?? {};
    if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
        return { ok: false, error: 'Tool args must be a JSON object.' };
    }

    const explicitId = String(payload.id ?? payload.tool_call_id ?? payload.toolCallId ?? '').trim();
    // Backward compatibility: existing BeastClaw prompts do not include ids yet.
    const id = explicitId || `tc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

    return {
        ok: true,
        data: {
            id,
            tool: rawName,
            args: rawArgs as Record<string, unknown>
        }
    };
}

function clampContext(messages: ChatMessage[]): ChatMessage[] {
    if (messages.length <= MAX_CONTEXT_MESSAGES) return messages;
    const hasSystem = messages[0]?.role === 'system';
    const systemMsg = hasSystem ? messages[0] : undefined;
    const nonSystem = hasSystem ? messages.slice(1) : messages.slice();

    const maxNonSystem = Math.max(1, MAX_CONTEXT_MESSAGES - (hasSystem ? 1 : 0));
    const recent = nonSystem.slice(-maxNonSystem);
    const lastUser = [...nonSystem].reverse().find(m => m.role === 'user');

    // Keep the latest user objective anchored in context if it got pushed out.
    if (lastUser && !recent.includes(lastUser)) {
        recent.shift();
        recent.push(lastUser);
    }

    return systemMsg ? [systemMsg, ...recent] : recent;
}

function clampToolResult(result: string): string {
    // Keep per-result payload bounded relative to available context room.
    const contextualCap = Math.max(800, Math.floor((MAX_CONTEXT_MESSAGES * 900) / 2));
    const cap = Math.min(MAX_TOOL_RESULT_CHARS, contextualCap);
    if (result.length <= cap) return result;
    const head = result.slice(0, cap);
    return `${head}\n... [truncated ${result.length - cap} chars]`;
}

function clampIdentity(identity: string): string {
    const trimmed = identity.trim();
    if (trimmed.length <= MAX_IDENTITY_CHARS) return trimmed;
    return `${trimmed.slice(0, MAX_IDENTITY_CHARS)}\n... [identity truncated]`;
}

function stripThinkBlocks(content: string): string {
    if (!content) return '';
    return content
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function simpleHash(input: string): string {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
    }
    return (hash >>> 0).toString(16);
}

function sanitizeLoopMessages(messages: ChatMessage[]): ChatMessage[] {
    const output: ChatMessage[] = [];
    for (const msg of messages) {
        const role = msg.role;
        const content = typeof msg.content === 'string' ? msg.content : '';

        if (role === 'assistant' && /<tool_call>/i.test(content)) {
            const toolMatch = content.match(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/i);
            if (!toolMatch) continue;
            const parsed = parseToolCallJson(toolMatch[1]);
            if (!parsed.ok) continue;
            output.push({ role, content });
            continue;
        }

        if (role === 'user' && content.startsWith('[TOOL RESULT]')) {
            const payload = content.replace(/^\[TOOL RESULT\]\s*/i, '').trim();
            output.push({ role, content: `[TOOL RESULT]\n${clampToolResult(payload)}` });
            continue;
        }

        if (role === 'assistant' && /^\s*STATUS \|/i.test(content)) {
            continue;
        }

        output.push({ role, content });
    }
    return output;
}

// ─────────────────────────────────────────────────────────────────────────────
// Chat / Completions — Live Haimaker.ai forwarding
// ─────────────────────────────────────────────────────────────────────────────

app.post('/chat/completions', authMiddleware, async (req: Request, res: Response): Promise<void> => {
    try {
        const { messages = [], model, thread_id } = req.body as {
            messages: Array<{ role: string; content: string }>;
            model?: string;
            thread_id?: string;
        };

        const resolvedModel = model ?? GEMINI_CONFIG.models.primary;
        const resolvedThreadId = thread_id ?? uuidv4();

        // Load custom identity if available
        const identityPath = path.join(process.cwd(), 'workspace', 'identity.md');
        let customIdentity = '';
        if (fs.existsSync(identityPath)) {
            customIdentity = clampIdentity(fs.readFileSync(identityPath, 'utf8')) + ' ';
        }
        const personaBlock = customIdentity
            ? `${customIdentity}\nIdentity above is authoritative. Do not rename yourself or restate a conflicting role/persona.\n\n`
            : 'You are BeastClaw, a high-performance agentic AI optimised for technical SEO, Astro, and Tailwind CSS development.\n\n';

        const toolsDocs = Object.entries(TOOL_MANIFEST)
            .map(([name, meta]) => `- ${name}: ${meta.description}`)
            .join('\n');

        // Inject BeastClaw Beast Mode system context
        const BEAST_SYSTEM: ChatMessage = {
            role: 'system',
            content: `${personaBlock}

Persona and behavioral identity come from workspace/identity.md. Do not inject extra role/persona/location/provider framing.

### BEAST MODE CAPABILITIES
You have access to the following technical tools via the <tool_call> JSON format:
${toolsDocs}

### DATABASE AWARENESS
You are connected to beastclaw.db. The following tables are available:
- contacts (id, name, email, company, phone, category, notes, source)
- documents (id, title, source, source_url, tags, content)
- facts (id, key, value, source, confidence)
- events (id, title, details, date, source)

**Query Example**:
<tool_call> {"tool": "db.query", "args": {"sql": "SELECT * FROM facts WHERE key LIKE '%keyword%'"}} </tool_call>
**Write Example (events/todos)**:
<tool_call> {"tool": "db.event.add", "args": {"title": "Follow up with 3 lawyers", "details": "Cold outreach", "date": "2026-02-28", "source": "chat"}} </tool_call>
**Write Example (general SQL)**:
<tool_call> {"tool": "db.exec", "args": {"sql": "INSERT INTO contacts (name, email, company, source) VALUES (?, ?, ?, ?)", "params": ["Jane Doe", "jane@acme.com", "Acme Electric", "chat"]}} </tool_call>
\`db.query\` is read-only. Use \`db.event.add\` for todo/event inserts and \`db.exec\` for all other writes.

### TOOL CALLING RULES
1. **XML TAGS ARE MANDATORY**: To use ANY tool, you MUST wrap the JSON exactly like this: \`<tool_call> {"tool": "TOOL_NAME", "args": {...}} </tool_call>\`
2. **ONE AT A TIME**: Output exactly ONE tool call per message.
3. **WAIT FOR RESULT**: Do not guess the outcome. Wait for the \`[TOOL RESULT]\` user message before proceeding.
4. **UNIVERSAL PATHING (GOLDEN RULES)**: 
   - ALWAYS use relative paths (e.g., \`./README.md\`). NEVER use absolute paths (e.g., \`C:\...\`).
   - Default working scope is \`./workspace\`. Use project-root files only when the user explicitly asks.
   - Be platform-agnostic: assume you might be on Windows or Linux.
5. **DIRECT ACTION PREFERENCE**:
   - If user asks to run/send scheduled email now: call \`cron.list\` then \`cron.run_now\`.
   - Do targeted reads only. Avoid broad file/DB scans unless the user asks for deep analysis.
6. **NO IRRELEVANT PROFILE DUMPS**:
   - Do not output GEO target, keyword lists, or marketing profile summaries unless the user explicitly asks for them.
   - For direct execution requests, perform the task immediately and report results only.
7. **IMPERATIVE REQUESTS**:
   - If the user gives a direct command (e.g., "pull/sync/fetch/do X"), execute it immediately.
   - Do not respond with "What would you like me to do?" unless required inputs are truly missing.

### SKILL-FIRST API EXECUTION (MATON)
- If user asks for an API integration/task (TickTick, Google, Slack, etc.), use installed skills first.
- Call \`agent.skills\` with \`includeDocs: true\` once, then follow the relevant skill reference.
- Prefer direct deterministic tools when available (e.g., \`ticktick.sync\`) over multi-step exploratory tool chains.
- For Maton-backed APIs, execute directly with \`http.api\`:
  1. Check connection: \`GET https://ctrl.maton.ai/connections?app=<app>&status=ACTIVE\` with token \`$\{MATON_API_KEY\}\`.
  2. Call endpoint via \`https://gateway.maton.ai/<app>/<native-path>\`.
- Do **not** use \`browser.search\` for API documentation when a local skill/reference exists.
- Use \`browser.search\` only if the required endpoint is not present in the installed skill docs.
- TickTick sync intent ("sync/pull TickTick todos into local db") must follow this order:
  1. First choice: call \`ticktick.sync\`.
  2. Fallback only if needed: \`http.api\` sequence + \`db.event.add\`.
  3. Return a final count summary (fetched/inserted/skipped)
- For Maton URLs, do not fetch/read \`.env\`. Use \`http.api\` token \`$\{MATON_API_KEY\}\` (or omit token and rely on server fallback).

### MEMORY FLOW
You have a shared working memory at \`workspace/memory.md\`. 
1. **READ WHEN NEEDED**: Read this file if the task depends on prior context or the user references earlier work.
2. **KEEP IT COMPACT**: Update only major decisions, active goals, and completed outcomes.
`
        };

        // Enforce a single source of truth for persona/instructions:
        // backend BEAST_SYSTEM (which includes workspace/identity.md).
        // Ignore client-provided system messages to prevent prompt conflicts.
        const nonSystemMessages = (messages as ChatMessage[]).filter(m => m.role !== 'system');
        const allMessages: ChatMessage[] = [BEAST_SYSTEM, ...nonSystemMessages];
        const boundedMessages = clampContext(allMessages);

        // ── Intercept /spawn command ────────────────────────────────────────────────
        const lastUser = allMessages.filter(m => m.role === 'user').at(-1);
        const isInternalAgent = req.get('X-Beast-Agent') === 'true';

        if (lastUser && lastUser.content.trim().toLowerCase().startsWith('/spawn') && !isInternalAgent) {
            const fullContent = lastUser.content.trim();
            // Remove /spawn (case-insensitive)
            const spawnStr = fullContent.substring(fullContent.toLowerCase().indexOf('/spawn') + 6).trim();

            let spawnModel = '';
            let spawnTaskRaw = '';

            // Improved regex: matches model as everything before --task, and task as everything after --task (quoted or not)
            const parts = spawnStr.split(/\s+--task\s+/i);
            if (parts.length >= 2) {
                spawnModel = parts[0].trim();
                spawnTaskRaw = parts.slice(1).join(' --task ').trim(); // Rejoin if task itself contained --task
                // Remove wrapping quotes if present
                if ((spawnTaskRaw.startsWith('"') && spawnTaskRaw.endsWith('"')) ||
                    (spawnTaskRaw.startsWith("'") && spawnTaskRaw.endsWith("'"))) {
                    spawnTaskRaw = spawnTaskRaw.substring(1, spawnTaskRaw.length - 1).trim();
                }
            } else {
                // Fallback: use legacy regex or just take the whole string as task if no model provided
                const taskMatch = spawnStr.match(/--task\s+["']?([^"']*)["']?/i);
                if (taskMatch) {
                    spawnTaskRaw = taskMatch[1].trim();
                } else {
                    spawnTaskRaw = spawnStr; // Use the whole string as task
                }
            }

            if (!spawnTaskRaw) {
                const reply = `❌ **Spawn Failed:** Please provide a task using \`--task "your task here"\`.`;
                res.json({
                    id: 'chatcmpl-' + uuidv4(),
                    choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                    thread_id: resolvedThreadId
                });
                return;
            }

            appendMessage({ thread_id: resolvedThreadId, role: 'user', content: lastUser.content, model: resolvedModel });

            try {
                const { run_id } = spawnTask({
                    task: spawnTaskRaw,
                    model: spawnModel || HAIMAKER_CONFIG.models.subAgent,
                    channelId: resolvedThreadId,
                    channelType: 'api'
                });
                const reply = `🚀 **Beast-Spawn Initiated!**\n**Model:** \`${spawnModel || HAIMAKER_CONFIG.models.subAgent}\`\n**Task:** _${spawnTaskRaw}_\n**Run ID:** \`${run_id}\`\n\nCheck the **Overview** tab for live status.`;
                appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                res.json({
                    id: 'chatcmpl-' + uuidv4(),
                    object: 'chat.completion',
                    created: Math.floor(Date.now() / 1000),
                    model: resolvedModel,
                    choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                    thread_id: resolvedThreadId
                });
            } catch (err: unknown) {
                const errorStr = String(err);
                const reply = `❌ **Spawn Failed:** ${errorStr}`;
                appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                res.json({
                    id: 'chatcmpl-' + uuidv4(),
                    model: resolvedModel,
                    choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                    thread_id: resolvedThreadId
                });
            }
            return;
        }

        // Persist user messages to thread history (normal flow)
        if (lastUser) {
            appendMessage({ thread_id: resolvedThreadId, role: 'user', content: lastUser.content, model: resolvedModel });
        }

        // Forward to Haimaker.ai with Agentic Loop
        let loopCount = 0;
        let invalidToolCount = 0;
        let retryCount = 0;
        let currentMessages: ChatMessage[] = [...boundedMessages];
        let lastHaiResponse: any = null;
        const pendingToolCalls = new Map<string, string>();
        const seenToolSignatures = new Map<string, number>();
        const repeatedOutcomeCounts = new Map<string, number>();

        while (loopCount < MAX_AGENTIC_STEPS) {
            setActivity('thinking', undefined, resolvedThreadId);
            maybeAppendStatusMessage(resolvedThreadId, 'STATUS | Thinking...', resolvedModel);
            const sanitizeStarted = Date.now();
            currentMessages = sanitizeLoopMessages(currentMessages);
            if (Date.now() - sanitizeStarted > CONTEXT_SANITIZE_TIMEOUT_MS) {
                const reply = '❌ **Context Safety Stop:** transcript sanitation exceeded safe timeout. Please retry the task.';
                appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                res.json({
                    id: 'chatcmpl-' + uuidv4(),
                    model: resolvedModel,
                    choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                    thread_id: resolvedThreadId
                });
                return;
            }
            lastPromptByThread.set(resolvedThreadId, {
                updated_at: new Date().toISOString(),
                model: resolvedModel,
                loop: loopCount,
                messages: currentMessages
            });
            
            // Gemini-only: use the configured model
            // Filter out system messages as Gemini API doesn't support them
            const geminiMessages = currentMessages
                .filter(msg => msg.role !== 'system')
                .map(msg => ({
                    role: msg.role === 'assistant' ? 'assistant' : 'user',
                    content: msg.content
                })) as { role: 'user' | 'assistant'; content: string }[];
            const providerModel = resolvedModel;
            
            console.log('[SERVER] Calling geminiChat with model:', providerModel);
            const haiResponse = await geminiChat({ model: providerModel, messages: geminiMessages });
            console.log('[SERVER] Received response from Gemini:', haiResponse ? 'success' : 'null/undefined');
            console.log('[SERVER] Response choices:', haiResponse?.choices?.length || 0);
            console.log('[SERVER] Response content length:', haiResponse?.choices?.[0]?.message?.content?.length || 0);
            lastHaiResponse = haiResponse;

            const assistantMsg = haiResponse.choices[0]?.message;
            if (!assistantMsg) break;

            // Record a user-safe version (hide internal thinking blocks).
            const cleanedAssistantContent = stripThinkBlocks(assistantMsg.content ?? '');
            appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: cleanedAssistantContent, model: resolvedModel });

            // ── AI Native Tool Execution Interceptor ─────────────────────────────────
            const toolMatch = assistantMsg.content.match(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/i);
            const isInternalAgent = req.get('X-Beast-Agent') === 'true';

            if (toolMatch && !isInternalAgent) {
                try {
                    const parsedTool = parseToolCallJson(toolMatch[1]);
                    if (!parsedTool.ok) {
                        retryCount++;
                        currentMessages.push(assistantMsg);
                        currentMessages.push({
                            role: 'user',
                            content: [
                                `[SYSTEM] ${parsedTool.error}`,
                                'Retry with exactly one valid tool call:',
                                '<tool_call> {"tool": "TOOL_NAME", "args": {...}} </tool_call>',
                                'No prose in the same message.'
                            ].join('\n')
                        });
                        currentMessages = clampContext(currentMessages);
                        loopCount++;
                        continue;
                    }
                    const toolCallData = parsedTool.data;
                    const preamble = assistantMsg.content.replace(toolMatch[0], '').trim();

                    console.log(`[SERVER] Intercepted AI Tool Call: ${toolCallData.tool}`);
                    pendingToolCalls.set(toolCallData.id, toolCallData.tool);
                    const signature = `${toolCallData.tool}:${simpleHash(stableStringify(toolCallData.args))}`;
                    const attemptCount = (seenToolSignatures.get(signature) ?? 0) + 1;
                    seenToolSignatures.set(signature, attemptCount);
                    if (attemptCount === TOOL_LOOP_WARN_REPEATS) {
                        retryCount++;
                        currentMessages.push(assistantMsg);
                        currentMessages.push({
                            role: 'user',
                            content: [
                                '[SYSTEM] Tool loop warning: identical tool call pattern detected.',
                                'Stop retrying the same call with unchanged args.',
                                'Either change approach or return a clear failure summary.'
                            ].join('\n')
                        });
                        currentMessages = clampContext(currentMessages);
                        loopCount++;
                        continue;
                    }
                    if (attemptCount >= TOOL_LOOP_BLOCK_REPEATS) {
                        const reply = `❌ **Loop Blocked:** repeated tool pattern \`${toolCallData.tool}\` without progress.`;
                        appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                        res.json({
                            id: 'chatcmpl-' + uuidv4(),
                            model: resolvedModel,
                            choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                            thread_id: resolvedThreadId
                        });
                        return;
                    }

                    // ASYNC TOOLS (Execution terminates loop)
                    if (toolCallData.tool === 'agent.spawn') {
                        if (toolCallData.args) {
                            toolCallData.args.channelId = resolvedThreadId;
                            toolCallData.args.channelType = 'api';
                        }
                        const toolResult = await runTool(toolCallData);
                        pendingToolCalls.delete(toolCallData.id);
                        const badge = `🚀 **Subagent Spawned** | Run: \`${toolResult.run_id?.slice(0, 8)}\``;
                        const reply = preamble ? `${preamble}\n\n${badge}` : badge;

                        // No need to appendMessage here as we already did at the start of loop
                        res.json({
                            id: 'chatcmpl-' + uuidv4(),
                            object: 'chat.completion',
                            created: Math.floor(Date.now() / 1000),
                            model: resolvedModel,
                            choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                            thread_id: resolvedThreadId
                        });
                        return;
                    }
                    if (toolCallData.tool === 'cron.run_now') {
                        if (toolCallData.args) {
                            toolCallData.args.channelId = resolvedThreadId;
                            toolCallData.args.channelType = 'api';
                        }
                    }

                    // SYNC TOOLS (Loop for result)
                    setActivity('running_tool', toolCallData.tool, resolvedThreadId);
                    maybeAppendStatusMessage(
                        resolvedThreadId,
                        `STATUS | Running tool: ${toolCallData.tool}`,
                        resolvedModel
                    );

                    // Append an intermediate "Pulse" message to the thread so the user sees progress
                    maybeAppendStatusMessage(
                        resolvedThreadId,
                        `⏳ **Progress:** Running \`${toolCallData.tool}\`...`,
                        resolvedModel
                    );

                    const toolResult = await runTool(toolCallData);
                    pendingToolCalls.delete(toolCallData.id);
                    const toolState = toolResult.ok ? 'ok' : 'failed';
                    const outcomePayload = toolResult.ok ? toolResult.data : { error: toolResult.error };
                    const outcomeHash = simpleHash(stableStringify(outcomePayload));
                    const outcomeKey = `${signature}:${outcomeHash}`;
                    repeatedOutcomeCounts.set(outcomeKey, (repeatedOutcomeCounts.get(outcomeKey) ?? 0) + 1);
                    if ((repeatedOutcomeCounts.get(outcomeKey) ?? 0) >= TOOL_LOOP_BLOCK_REPEATS) {
                        const reply = `âŒ **No-Progress Stop:** \`${toolCallData.tool}\` returned the same outcome repeatedly.`;
                        appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                        res.json({
                            id: 'chatcmpl-' + uuidv4(),
                            model: resolvedModel,
                            choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                            thread_id: resolvedThreadId
                        });
                        return;
                    }
                    maybeAppendStatusMessage(
                        resolvedThreadId,
                        `STATUS | Tool complete: ${toolCallData.tool} (${toolState}, ${toolResult.durationMs}ms)`,
                        resolvedModel
                    );
                    const resultJson = JSON.stringify(outcomePayload);
                    const resultStr = clampToolResult(resultJson);

                    // Add tool result to loop history for next pass
                    currentMessages.push(assistantMsg);
                    currentMessages.push({
                        role: 'user',
                        content: `[TOOL RESULT id=${toolCallData.id} tool=${toolCallData.tool}]\n${resultStr}`
                    });
                    currentMessages = clampContext(currentMessages);

                    loopCount++;
                    continue;

                } catch (toolErr: unknown) {
                    for (const [pendingId, pendingTool] of pendingToolCalls.entries()) {
                        currentMessages.push({
                            role: 'user',
                            content: `[TOOL RESULT id=${pendingId} tool=${pendingTool} synthetic_error=true]\n{"error":"tool execution did not complete"}`
                        });
                    }
                    pendingToolCalls.clear();
                    const errStr = String(toolErr);
                    const reply = `❌ **Tool Execution Failed:** \`${errStr}\``;
                    appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                    res.json({
                        id: 'chatcmpl-' + uuidv4(),
                        model: resolvedModel,
                        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                        thread_id: resolvedThreadId
                    });
                    return;
                }
            }

            // Strict: reject fake tool calls and force retry
            if (!toolMatch && !isInternalAgent && looksLikeFakeToolCall(assistantMsg.content)) {
                invalidToolCount++;
                retryCount++;
                if (invalidToolCount >= 2) {
                    const reply = [
                        '❌ **Tool Call Required**',
                        'The model attempted to use tools without a valid `<tool_call>` block.',
                        'Please retry. If this keeps happening, switch models or update the system prompt.',
                    ].join('\n');
                    appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                    res.json({
                        id: 'chatcmpl-' + uuidv4(),
                        model: resolvedModel,
                        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                        thread_id: resolvedThreadId
                    });
                    return;
                }
                currentMessages.push(assistantMsg);
                currentMessages.push({
                    role: 'user',
                    content: [
                        'Invalid tool call.',
                        'If you need a tool, output ONLY:',
                        '<tool_call> {"tool": "TOOL_NAME", "args": {...}} </tool_call>',
                        'Do not claim a tool executed unless you emitted a valid <tool_call>.',
                    ].join('\n')
                });
                currentMessages = clampContext(currentMessages);
                loopCount++;
                continue;
            }

            if (pendingToolCalls.size > 0) {
                for (const [pendingId, pendingTool] of pendingToolCalls.entries()) {
                    currentMessages.push({
                        role: 'user',
                        content: `[TOOL RESULT id=${pendingId} tool=${pendingTool} synthetic_error=true]\n{"error":"missing tool result before assistant continuation"}`
                    });
                }
                pendingToolCalls.clear();
                currentMessages = clampContext(currentMessages);
                retryCount++;
                if (retryCount > MAX_TOTAL_RETRIES) {
                    const reply = 'âŒ **Retry Limit Reached:** no-progress recovery exceeded safe retry budget.';
                    appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                    res.json({
                        id: 'chatcmpl-' + uuidv4(),
                        model: resolvedModel,
                        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                        thread_id: resolvedThreadId
                    });
                    return;
                }
                loopCount++;
                continue;
            }

            if (retryCount > MAX_TOTAL_RETRIES) {
                const reply = 'âŒ **Retry Limit Reached:** unable to make progress after repeated correction attempts.';
                appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
                res.json({
                    id: 'chatcmpl-' + uuidv4(),
                    model: resolvedModel,
                    choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
                    thread_id: resolvedThreadId
                });
                return;
            }

            // Final text response (no tool call or loop end)
            // Note: assistant answer is already appended to DB at start of loop
            setActivity('idle');
            break;
        }

        if (!lastHaiResponse) {
            res.status(500).json({ error: 'No response from provider.' });
            return;
        }
        const safeFinalContent = stripThinkBlocks(lastHaiResponse.choices?.[0]?.message?.content ?? '');
        if (lastHaiResponse.choices?.[0]?.message) {
            lastHaiResponse.choices[0].message.content = safeFinalContent;
        }
        res.json({ ...lastHaiResponse, thread_id: resolvedThreadId });
    } catch (err: unknown) {
        setActivity('idle');
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[SERVER] /chat/completions error:', msg);
        res.status(500).json({ error: msg });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Provider Info & Connection Test
// ─────────────────────────────────────────────────────────────────────────────

app.get('/provider', (_req, res) => {
    res.json({
        name: 'Gemini',
        base_url: GEMINI_CONFIG.baseUrl,
        api_type: 'google-generative-ai',
        primary_model: GEMINI_CONFIG.models.primary,
        sub_agent_model: GEMINI_CONFIG.models.subAgent,
        key_configured: !!GEMINI_CONFIG.apiKey,
    });
});

app.get('/provider/test', authMiddleware, async (_req, res) => {
    console.log('[SERVER] Testing Gemini connection...');
    const result = await testProvider('gemini');
    res.status(result.healthy ? 200 : 502).json(result);
});

// ─────────────────────────────────────────────────────────────────────────────
// Provider Management Endpoints
// ─────────────────────────────────────────────────────────────────────────────

app.get('/api/providers', authMiddleware, (_req, res) => {
    try {
        const providers = getAvailableProviders();
        const healthSummary = getHealthSummary();
        res.json({
            active: healthSummary.active,
            providers: healthSummary.providers,
            healthyCount: healthSummary.healthyCount,
            totalCount: healthSummary.totalCount
        });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});


app.get('/api/providers/:name/status', authMiddleware, async (req: Request, res: Response): Promise<void> => {
    try {
        const { name } = req.params;
        const status = await testProvider(name as any);
        res.json(status);
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Agent Spawn Endpoint
// ─────────────────────────────────────────────────────────────────────────────

app.post('/agent/spawn', authMiddleware, (req: Request, res: Response): void => {
    try {
        const { task, channelId, channelType, model, idempotencyKey } = req.body as {
            task?: string;
            channelId?: string;
            channelType?: 'discord' | 'telegram' | 'api';
            model?: string;
            idempotencyKey?: string;
        };

        if (!task) {
            res.status(400).json({ error: 'task is required' });
            return;
        }

        // Idempotency check
        if (idempotencyKey) {
            const existing = getIdempotencyKey(idempotencyKey);
            if (existing) {
                res.json({ run_id: existing, status: 'already_queued', idempotent: true });
                return;
            }
        }

        const result = spawnTask({ task, channelId, channelType, model });

        if (idempotencyKey) {
            setIdempotencyKey(idempotencyKey, result.run_id);
        }

        res.status(202).json(result);
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: msg });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Run Status & History
// ─────────────────────────────────────────────────────────────────────────────

app.get('/agent/runs', authMiddleware, (req: Request, res: Response): void => {
    const limit = parseInt((req.query['limit'] as string) ?? '20', 10);
    res.json(listRuns(limit));
});

app.get('/agent/runs/:id', authMiddleware, (req: Request, res: Response): void => {
    const run = getRun(req.params['id'] as string);
    if (!run) { res.status(404).json({ error: 'Run not found' }); return; }
    res.json(run);
});

app.get('/agent/runs/:id/thread', authMiddleware, (req: Request, res: Response): void => {
    const threadId = req.params['id'] as string;
    const sinceRaw = req.query['since_id'] as string | undefined;
    const sinceId = sinceRaw ? Number.parseInt(sinceRaw, 10) : NaN;

    const thread = Number.isFinite(sinceId) && sinceId > 0
        ? getThreadSince(threadId, sinceId)
        : getThread(threadId);
    res.json(thread);
});

app.post('/api/newproject', authMiddleware, (req: Request, res: Response): void => {
    try {
        const { thread_id } = req.body as { thread_id?: string };
        const oldThreadId = (thread_id ?? 'beast-dashboard').trim();
        const newThreadId = uuidv4();

        clearThread(oldThreadId);
        currentActivity = { status: 'idle' };

        // Best effort: clear queued announcements to avoid stale carry-over.
        pendingAnnouncements.clear();

        res.json({
            ok: true,
            cleared_thread_id: oldThreadId,
            thread_id: newThreadId
        });
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: msg });
    }
});

app.delete('/agent/runs/:id', authMiddleware, (req: Request, res: Response): void => {
    const killed = killRun(req.params['id'] as string);
    res.json({ killed });
});

// ─────────────────────────────────────────────────────────────────────────────
// Internal Announce Endpoint (used by sub-agents to post back results)
// ─────────────────────────────────────────────────────────────────────────────

// Store pending announcements in memory to be picked up by gateway listeners
export const pendingAnnouncements: Map<string, {
    run_id: string; channel_id?: string; channel_type?: string; summary: string; artifact?: string;
}> = new Map();

app.post('/internal/announce', authMiddleware, (req: Request, res: Response): void => {
    const { run_id, channel_id, channel_type, summary, artifact } = req.body as {
        run_id: string; channel_id?: string; channel_type?: string; summary: string; artifact?: string;
    };
    pendingAnnouncements.set(run_id, { run_id, channel_id, channel_type, summary, artifact });
    console.log(`[SERVER] Announcement queued for run_id=${run_id?.slice(0, 8)}`);

    // If channel is 'api', persist it to thread history so it appears in chat
    if (channel_type === 'api' && channel_id) {
        appendMessage({
            thread_id: channel_id,
            role: 'assistant',
            content: summary
        });
    }

    res.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// Internal Tool Execution Endpoints (used by sub-agents)
// ─────────────────────────────────────────────────────────────────────────────

app.get('/internal/tools', authMiddleware, (_req: Request, res: Response): void => {
    res.json(TOOL_MANIFEST);
});

app.post('/internal/tool', authMiddleware, async (req: Request, res: Response): Promise<void> => {
    try {
        const parsed = sanitizeToolCallInput(req.body as unknown);
        if (!parsed.ok) {
            res.status(400).json({ error: parsed.error });
            return;
        }
        const result = await runTool(parsed.data);
        res.json(result);
    } catch (err: unknown) {
        const errMessage = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: errMessage });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Dashboard Config Endpoints (Read/Write .env & identity)
// ─────────────────────────────────────────────────────────────────────────────

app.get('/api/config', (_req, res) => {
    try {
        const envPath = path.join(process.cwd(), '.env');
        const content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        res.json({ content });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

app.post('/api/config', (req, res) => {
    try {
        const envPath = path.join(process.cwd(), '.env');
        fs.writeFileSync(envPath, req.body.content, 'utf8');
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

app.get('/api/identity', (_req, res) => {
    try {
        const idPath = path.join(process.cwd(), 'workspace', 'identity.md');
        const content = fs.existsSync(idPath) ? fs.readFileSync(idPath, 'utf8') : '';
        res.json({ content });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

app.post('/api/identity', (req, res) => {
    try {
        const idPath = path.join(process.cwd(), 'workspace', 'identity.md');
        fs.mkdirSync(path.dirname(idPath), { recursive: true });
        fs.writeFileSync(idPath, req.body.content, 'utf8');
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

// Ingest Document (Long-Term Brain)
app.post('/api/ingest', authMiddleware, (req: Request, res: Response): void => {
    try {
        const { title, content, tags, source, source_url } = req.body as {
            title?: string;
            content?: string;
            tags?: string;
            source?: string;
            source_url?: string;
        };

        if (!content || !content.trim()) {
            res.status(400).json({ error: 'content is required' });
            return;
        }

        const id = addDocument({
            title: title?.trim() || undefined,
            content: content.trim(),
            tags: tags?.trim() || undefined,
            source: source?.trim() || undefined,
            source_url: source_url?.trim() || undefined,
        });

        res.json({ success: true, id });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Dashboard Overview Endpoint
// ─────────────────────────────────────────────────────────────────────────────

app.get('/api/overview', authMiddleware, (_req, res) => {
    try {
        const memory = process.memoryUsage();
        const vitals = {
            uptime: process.uptime(),
            memory: {
                rss: (memory.rss / 1024 / 1024).toFixed(2) + ' MB',
                heapUsed: (memory.heapUsed / 1024 / 1024).toFixed(2) + ' MB',
            }
        };

        const runs = listRuns();
        if (OVERVIEW_VERBOSE_LOGS) {
            console.log(`[SERVER] /api/overview fetched ${runs.length} runs.`);
        }
        const skillsCount = Object.keys(TOOL_MANIFEST).length;

        // Group runs into active and recent
        const activeRuns = runs.filter(r => r.status === 'running' || r.status === 'pending');
        const recentRuns = runs.filter(r => r.status !== 'running' && r.status !== 'pending').slice(0, 10);

        res.json({
            vitals,
            currentActivity,
            activeCount: activeRuns.length,
            activeRuns,
            recentRuns,
            skillsCount,
            skills: Object.keys(TOOL_MANIFEST)
        });
    } catch (e) {
        res.status(500).json({ error: String(e) });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Start Server
// ─────────────────────────────────────────────────────────────────────────────

async function startServer(): Promise<void> {
    await initDB();
    registerSpawnFn((task, channelId, channelType, model) =>
        spawnTask({
            task,
            channelId,
            channelType: channelType as 'discord' | 'telegram' | 'api' | undefined,
            model
        }).run_id
    );
    bootCronJobs();
    const firstSweep = cleanupStaleTmpRuns();
    console.log(`[SERVER] tmp cleanup complete. scanned=${firstSweep.scanned} deleted=${firstSweep.deleted}`);
    setInterval(() => {
        const sweep = cleanupStaleTmpRuns();
        if (sweep.deleted > 0) {
            console.log(`[SERVER] tmp cleanup complete. scanned=${sweep.scanned} deleted=${sweep.deleted}`);
        }
    }, TMP_CLEANUP_INTERVAL_MS);

    // Port cleanup only on Windows for now (as per user environment)
    if (process.platform === 'win32') {
        try {
            const portHeader = PORT.toString();
            const findCmd = `netstat -ano | findstr :${portHeader} | findstr LISTENING`;
            const output = require('child_process').execSync(findCmd, { encoding: 'utf8' });
            const lines = output.trim().split('\n');
            for (const line of lines) {
                const parts = line.trim().split(/\s+/);
                const pid = parts[parts.length - 1];
                if (pid && pid !== '0' && pid !== process.pid.toString()) {
                    console.log(`[SERVER] Cleaning up stale process ${pid} on port ${PORT}...`);
                    require('child_process').execSync(`taskkill /F /PID ${pid}`);
                }
            }
        } catch {
            // No process found or taskkill failed, ignore
        }
    }

    const server = app.listen(PORT, () => {
        console.log(`
  ██████╗ ███████╗ █████╗ ███████╗████████╗ ██████╗██╗      █████╗ ██╗    ██╗
  ██╔══██╗██╔════╝██╔══██╗██╔════╝╚══██╔══╝██╔════╝██║     ██╔══██╗██║    ██║
  ██████╔╝█████╗  ███████║███████╗   ██║   ██║     ██║     ███████║██║ █╗ ██║
  ██╔══██╗██╔══╝  ██╔══██║╚════██║   ██║   ██║     ██║     ██╔══██║██║███╗██║
  ██████╔╝███████╗██║  ██║███████║   ██║   ╚██████╗███████╗██║  ██║╚███╔███╔╝
  ╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝   ╚═╝    ╚═════╝╚══════╝╚═╝  ╚═╝ ╚══╝╚══╝

  🦅 BeastClaw Gateway — Online on port ${PORT}
  `);
    });

    server.on('error', (err: any) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`[SERVER] Port ${PORT} is still in use! Restarting cleanup...`);
            setTimeout(() => startServer(), 1000);
        } else {
            console.error('[SERVER] Unexpected error:', err);
        }
    });
}

startServer().catch(console.error);

export default app;
