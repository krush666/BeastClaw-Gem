import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { initDB, getRun, listRuns, getThread, setIdempotencyKey, getIdempotencyKey, appendMessage } from './db';
import { spawnTask, getActiveCount, killRun } from './spawner';
import { haimakerChat, testHaimakerConnection, HAIMAKER_CONFIG, ChatMessage } from './haimaker';
import { runTool, TOOL_MANIFEST } from './tool-runner';

dotenv.config();

const app = express();
const PORT = parseInt(process.env.PORT ?? '18789', 10);
const BEASTCLAW_TOKEN = process.env.BEASTCLAW_TOKEN ?? '';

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

        const resolvedModel = model ?? HAIMAKER_CONFIG.models.primary;
        const resolvedThreadId = thread_id ?? uuidv4();

        // Load custom identity if available
        const identityPath = path.join(process.cwd(), 'workspace', 'identity.md');
        let customIdentity = '';
        if (fs.existsSync(identityPath)) {
            customIdentity = fs.readFileSync(identityPath, 'utf8').trim() + ' ';
        }

        const toolsDocs = JSON.stringify(TOOL_MANIFEST, null, 2);

        // Inject BeastClaw Beast Mode system context
        const BEAST_SYSTEM: ChatMessage = {
            role: 'system',
            content: `${customIdentity}You are BeastClaw, a high-performance agentic AI optimised for technical SEO, Astro, and Tailwind CSS development. 

You have access to the following technical tools via the <tool_call> JSON format:
${toolsDocs}

To use a tool, you MUST output exactly: <tool_call> {"tool": "TOOL_NAME", "args": {...}} </tool_call>
You can also spawn background sub-agents using "agent.spawn".
NEVER type "/spawn" in the chat yourself—that is only for the human user. 

Always think step-by-step. You are running in Beast Mode. GEO target: ${process.env.GEO_TARGET_LOCATION ?? 'global'}. Provider: haimaker (${resolvedModel}).`,
        };

        const allMessages: ChatMessage[] = (
            messages[0]?.role === 'system' ? messages : [BEAST_SYSTEM, ...messages]
        ) as ChatMessage[];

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
        let currentMessages: ChatMessage[] = [...allMessages];
        let lastHaiResponse: any = null;

        while (loopCount < 5) {
            const haiResponse = await haimakerChat({ model: resolvedModel, messages: currentMessages });
            lastHaiResponse = haiResponse;

            const assistantMsg = haiResponse.choices[0]?.message;
            if (!assistantMsg) break;

            // ── AI Native Tool Execution Interceptor ─────────────────────────────────
            const toolMatch = assistantMsg.content.match(/<tool_call>([\s\S]*?)<\/tool_call>/i);
            const isInternalAgent = req.get('X-Beast-Agent') === 'true';

            if (toolMatch && !isInternalAgent) {
                try {
                    const toolCallRaw = cleanJson(toolMatch[1]);
                    const toolCallData = JSON.parse(toolCallRaw);
                    const preamble = assistantMsg.content.replace(toolMatch[0], '').trim();

                    console.log(`[SERVER] Intercepted AI Tool Call: ${toolCallData.tool}`);

                    // ASYNC TOOLS (Execution terminates loop)
                    if (toolCallData.tool === 'agent.spawn') {
                        if (toolCallData.args) {
                            toolCallData.args.channelId = resolvedThreadId;
                            toolCallData.args.channelType = 'api';
                        }
                        const toolResult = await runTool(toolCallData);
                        const badge = `🚀 **Subagent Spawned** | Run: \`${toolResult.run_id?.slice(0, 8)}\``;
                        const reply = preamble ? `${preamble}\n\n${badge}` : badge;

                        appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: reply, model: resolvedModel });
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

                    // SYNC TOOLS (Loop for result)
                    const toolResult = await runTool(toolCallData);
                    const resultStr = JSON.stringify(toolResult.ok ? toolResult.data : { error: toolResult.error });

                    // Add AI's own thought + tool result to history for next pass
                    currentMessages.push(assistantMsg);
                    currentMessages.push({
                        role: 'user',
                        content: `[TOOL RESULT: ${toolCallData.tool}]\n${resultStr}`
                    });

                    loopCount++;
                    continue;

                } catch (toolErr: unknown) {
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

            // Final text response (no tool call or loop end)
            appendMessage({ thread_id: resolvedThreadId, role: 'assistant', content: assistantMsg.content, model: resolvedModel });
            break;
        }

        res.json({ ...lastHaiResponse, thread_id: resolvedThreadId });
    } catch (err: unknown) {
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
        name: HAIMAKER_CONFIG.name,
        base_url: HAIMAKER_CONFIG.baseUrl,
        api_type: HAIMAKER_CONFIG.apiType,
        primary_model: HAIMAKER_CONFIG.models.primary,
        sub_agent_model: HAIMAKER_CONFIG.models.subAgent,
        key_configured: !!HAIMAKER_CONFIG.apiKey,
    });
});

app.get('/provider/test', authMiddleware, async (_req, res) => {
    console.log('[SERVER] Testing Haimaker connection...');
    const result = await testHaimakerConnection();
    res.status(result.ok ? 200 : 502).json(result);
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
    const thread = getThread(req.params['id'] as string);
    res.json(thread);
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
        const { tool, args } = req.body as { tool: string; args: Record<string, unknown> };
        if (!tool || !args) {
            res.status(400).json({ error: 'Missing tool or args' });
            return;
        }
        const result = await runTool({ tool, args });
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
        console.log(`[SERVER] /api/overview fetched ${runs.length} runs.`);
        const skillsCount = Object.keys(TOOL_MANIFEST).length;

        // Group runs into active and recent
        const activeRuns = runs.filter(r => r.status === 'running' || r.status === 'pending');
        const recentRuns = runs.filter(r => r.status !== 'running' && r.status !== 'pending').slice(0, 10);

        res.json({
            vitals,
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
    app.listen(PORT, () => {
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
}

startServer().catch(console.error);

export default app;
