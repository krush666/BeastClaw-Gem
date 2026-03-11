#!/usr/bin/env node
/**
 * Beast-Spawn Runner
 * ─────────────────
 * Executed as a child process by the BeastClaw Spawner.
 * Runs an agentic loop: calling AI, executing tools, repeating until finished.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const task = process.env.BEAST_TASK ?? 'No task provided';
const runId = process.env.BEAST_RUN_ID ?? 'unknown';
const model = process.env.BEAST_MODEL ?? 'openai/gpt-oss-120b';
const workDir = path.normalize(process.env.BEAST_WORK_DIR ?? process.cwd());
const nestLevel = parseInt(process.env.BEAST_NEST_LEVEL ?? '0', 10);

const GATEWAY_PORT = process.env.PORT ?? '18789';
const GATEWAY_URL = `http://127.0.0.1:${GATEWAY_PORT}`;
const API_TOKEN = process.env.BEASTCLAW_TOKEN ?? '';
const MAX_ITERATIONS = Math.max(8, parseInt(process.env.SUBAGENT_MAX_ITERATIONS ?? '60', 10));
const MAX_CONTEXT_MESSAGES = Math.max(8, parseInt(process.env.SUBAGENT_MAX_CONTEXT_MESSAGES ?? '18', 10));
const MAX_TOOL_RESULT_CHARS = Math.max(800, parseInt(process.env.SUBAGENT_MAX_TOOL_RESULT_CHARS ?? '2500', 10));
const MAX_TOTAL_RETRIES = Math.max(2, parseInt(process.env.SUBAGENT_MAX_TOTAL_RETRIES ?? '8', 10));
const TOOL_LOOP_WARN_REPEATS = Math.max(2, parseInt(process.env.SUBAGENT_TOOL_LOOP_WARN_REPEATS ?? '3', 10));
const TOOL_LOOP_BLOCK_REPEATS = Math.max(TOOL_LOOP_WARN_REPEATS + 1, parseInt(process.env.SUBAGENT_TOOL_LOOP_BLOCK_REPEATS ?? '4', 10));
const EMAIL_SEND_TOOLS = new Set(['email.send', 'email.text', 'email.html']);
const TOOL_NAME_REGEX = /^[A-Za-z0-9_.-]+$/;

function cleanJson(str) {
    let cleaned = str.replace(/```json\s*|```\s*/gi, '').trim();
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        return cleaned.substring(firstBrace, lastBrace + 1);
    }
    return cleaned;
}

function sanitizeToolCallInput(raw, toolManifest) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, error: 'Tool call must be a JSON object.' };
    }

    const rawName = String(raw.tool ?? raw.name ?? '').trim();
    if (!rawName) {
        return { ok: false, error: 'Tool call is missing `tool`/`name`.' };
    }
    if (rawName.length > 64) {
        return { ok: false, error: 'Tool name exceeds 64 characters.' };
    }
    if (!TOOL_NAME_REGEX.test(rawName)) {
        return { ok: false, error: 'Tool name contains invalid characters.' };
    }
    if (!toolManifest || !Object.prototype.hasOwnProperty.call(toolManifest, rawName)) {
        return { ok: false, error: `Unknown tool: ${rawName}` };
    }

    const hasArgsField = Object.prototype.hasOwnProperty.call(raw, 'args')
        || Object.prototype.hasOwnProperty.call(raw, 'arguments')
        || Object.prototype.hasOwnProperty.call(raw, 'input');
    if (!hasArgsField) {
        return { ok: false, error: 'Tool call is missing `args`/`arguments`/`input`.' };
    }

    const rawArgs = raw.args ?? raw.arguments ?? raw.input ?? {};
    if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
        return { ok: false, error: 'Tool args must be a JSON object.' };
    }

    const explicitId = String(raw.id ?? raw.tool_call_id ?? raw.toolCallId ?? '').trim();
    const id = explicitId || `tc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

    return {
        ok: true,
        data: {
            id,
            tool: rawName,
            args: rawArgs
        }
    };
}

function extractToolCall(content, toolManifest) {
    if (!content || typeof content !== 'string') return null;

    // 1) Native BeastClaw format
    const xmlMatch = content.match(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/i);
    if (xmlMatch) {
        try {
            const parsed = JSON.parse(cleanJson(xmlMatch[1]));
            const sanitized = sanitizeToolCallInput(parsed, toolManifest);
            return sanitized.ok ? sanitized.data : null;
        } catch {
            return null;
        }
    }

    // 2) Codex-style format seen in some model outputs:
    //    <|channel|>commentary to=browser.search ... <|message|>{...}<|call|>
    const codexMatch = content.match(/to=([a-zA-Z0-9_.-]+)[\s\S]*?<\|message\|>\s*({[\s\S]*?})\s*<\|call\|>/i);
    if (codexMatch) {
        const tool = codexMatch[1].trim();
        try {
            const args = JSON.parse(cleanJson(codexMatch[2]));
            const sanitized = sanitizeToolCallInput({ tool, args }, toolManifest);
            return sanitized.ok ? sanitized.data : null;
        } catch {
            return null;
        }
    }

    // 3) Plain JSON fallback: {"tool":"...","args":{...}}
    if (content.includes('"tool"') && content.includes('{')) {
        try {
            const parsed = JSON.parse(cleanJson(content));
            const sanitized = sanitizeToolCallInput(parsed, toolManifest);
            return sanitized.ok ? sanitized.data : null;
        } catch {
            return null;
        }
    }

    return null;
}

function clampContext(messages) {
    if (!Array.isArray(messages) || messages.length <= MAX_CONTEXT_MESSAGES) return messages;
    const first = messages[0];
    const rest = messages.slice(-(MAX_CONTEXT_MESSAGES - 1));
    if (first && first.role === 'system') return [first, ...rest];
    return messages.slice(-MAX_CONTEXT_MESSAGES);
}

function clampToolResult(text) {
    const contextualCap = Math.max(800, Math.floor((MAX_CONTEXT_MESSAGES * 900) / 2));
    const cap = Math.min(MAX_TOOL_RESULT_CHARS, contextualCap);
    if (!text || text.length <= cap) return text;
    return `${text.slice(0, cap)}\n... [truncated ${text.length - cap} chars]`;
}

function taskRequiresEmailSend(taskText) {
    if (!taskText) return false;
    const normalized = String(taskText).toLowerCase();
    return normalized.includes('send to ') || normalized.includes('send email') || normalized.includes('email to');
}

function isRetryableGatewayError(err) {
    const msg = String(err?.message ?? err ?? '').toLowerCase();
    return (
        msg.includes('timed out') ||
        msg.includes('econnreset') ||
        msg.includes('socket hang up') ||
        msg.includes('gateway request timed out') ||
        msg.includes('haimaker upstream timeout') ||
        msg.includes('http 502') ||
        msg.includes('http 503') ||
        msg.includes('http 504')
    );
}

function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function simpleHash(input) {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
    }
    return (hash >>> 0).toString(16);
}

console.log(`[RUNNER] Beast-Spawn starting`);
console.log(`[RUNNER] Run ID    : ${runId}`);
console.log(`[RUNNER] Task      : ${task}`);
console.log(`[RUNNER] Model     : ${model}`);
console.log(`[RUNNER] Nest Level: ${nestLevel}`);
console.log(`[RUNNER] Work Dir  : ${workDir}`);

// ─────────────────────────────────────────────────────────────────────────────
// Main Execution Loop
// ─────────────────────────────────────────────────────────────────────────────

async function main() {
    try {
        // 1. Fetch available tools manifest
        const manifest = await gatewayRequest('GET', '/internal/tools');
        const toolDocs = JSON.stringify(manifest, null, 2);

        // Load custom identity if available from root workspace
        const identityPath = path.join(process.env.WORKSPACE_PATH || path.join(process.cwd(), '..'), 'identity.md');
        let customIdentity = '';
        if (fs.existsSync(identityPath)) {
            customIdentity = fs.readFileSync(identityPath, 'utf8').trim() + '\n\n';
        }
        const personaBlock = customIdentity
            ? `${customIdentity}Identity above is authoritative. Do not rename yourself or restate a conflicting role/persona.\n\n`
            : 'You are BeastClaw, an autonomous technical sub-agent.\n';

        const systemPrompt = `${personaBlock}
Complete the assigned task. You have access to the following tools:

${toolDocs}

If you need to use a tool, output exactly ONE JSON block in your message wrapped in <tool_call> tags.
Example:
<tool_call>
{
  "tool": "fs.read",
  "args": { "path": "package.json" }
}
</tool_call>

Wait for the result to be provided as a [TOOL RESULT] message before proceeding.
Do not guess the tool result. Wait for it.
The task is already provided in the first user message. Never claim "no task provided".
When you are completely finished with the task, output a clear summary of your work wrapped in <artifact> tags. This will end your execution.
Example:
<artifact>
# Task Complete
I have updated the files...
</artifact>`;

        let messages = [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: task }
        ];

        let result = '';
        let artifact = null;
        let iterations = 0;
        let retryCount = 0;
        const executedTools = new Set();
        const pendingToolCalls = new Map();
        const seenToolSignatures = new Map();
        const repeatedOutcomeCounts = new Map();

        while (iterations < MAX_ITERATIONS) {
            iterations++;
            console.log(`[RUNNER] Iteration ${iterations}...`);

            // 1. Call AI
            const aiResponse = await gatewayRequest('POST', '/chat/completions', {
                model,
                thread_id: runId,
                messages: clampContext(messages)
            });

            const content = aiResponse.choices?.[0]?.message?.content ?? '[No content]';
            const displayContent = content.slice(0, 1000) + (content.length > 1000 ? '...' : '');
            displayContent.split('\n').forEach(line => {
                console.log(`[RUNNER] ${line}`);
            });
            console.log(''); // Extra newline after AI response log
            messages.push({ role: 'assistant', content });
            messages = clampContext(messages);

            // 2. Check for Artifact (Finished)
            const artifactMatch = content.match(/<artifact>([\s\S]*?)<\/artifact>/i);
            if (artifactMatch) {
                const candidateArtifact = artifactMatch[1].trim();
                if (task && /no task provided|no specific task/i.test(candidateArtifact)) {
                    messages.push({
                        role: 'user',
                        content: `[SYSTEM] Invalid completion: a task was provided.\nTask: ${task}\nDo not output "No Task Provided". Continue execution and complete the task.`
                    });
                    messages = clampContext(messages);
                } else if (taskRequiresEmailSend(task) && !Array.from(executedTools).some(t => EMAIL_SEND_TOOLS.has(t))) {
                    messages.push({
                        role: 'user',
                        content: `[SYSTEM] Invalid completion: this task requires sending an email before completion.\nRequired: call one of ${Array.from(EMAIL_SEND_TOOLS).join(', ')} and receive a successful [TOOL RESULT].\nTask: ${task}\nDo not output <artifact> until the email has been sent.`
                    });
                    messages = clampContext(messages);
                } else {
                    artifact = candidateArtifact;
                    result = 'Task complete. Artifact generated.';
                    break;
                }
            }

            // 3. Check for Tool Call (supports both BeastClaw XML and Codex-style tool syntax)
            const toolCallData = extractToolCall(content, manifest);
            if (toolCallData && toolCallData.tool) {
                try {
                    pendingToolCalls.set(toolCallData.id, toolCallData.tool);
                    const signature = `${toolCallData.tool}:${simpleHash(stableStringify(toolCallData.args ?? {}))}`;
                    const attemptCount = (seenToolSignatures.get(signature) ?? 0) + 1;
                    seenToolSignatures.set(signature, attemptCount);
                    if (attemptCount === TOOL_LOOP_WARN_REPEATS) {
                        retryCount++;
                        messages.push({
                            role: 'user',
                            content: '[SYSTEM] Tool loop warning: repeated identical tool call detected. Change approach or return explicit failure.'
                        });
                        messages = clampContext(messages);
                        continue;
                    }
                    if (attemptCount >= TOOL_LOOP_BLOCK_REPEATS) {
                        result = `Loop blocked: repeated tool pattern ${toolCallData.tool} without progress.`;
                        break;
                    }
                    if (!toolCallData.args || typeof toolCallData.args !== 'object') {
                        toolCallData.args = {};
                    }
                    if (toolCallData.tool === 'fs.list' && !String(toolCallData.args.path ?? '').trim()) {
                        toolCallData.args.path = '.';
                    }
                    if (toolCallData.tool === 'shell.exec' && !toolCallData.args.cwd) {
                        toolCallData.args.cwd = '.'; // Default CWD for safety
                    }
                    console.log(`[RUNNER] Executing Tool: ${toolCallData.tool}`);

                    const toolResult = await gatewayRequest('POST', '/internal/tool', toolCallData);
                    pendingToolCalls.delete(toolCallData.id);
                    const toolOutput = clampToolResult(JSON.stringify(toolResult));
                    const outcomePayload = toolResult && toolResult.ok === true ? toolResult.data : { error: toolResult?.error ?? 'tool failed' };
                    const outcomeKey = `${signature}:${simpleHash(stableStringify(outcomePayload))}`;
                    repeatedOutcomeCounts.set(outcomeKey, (repeatedOutcomeCounts.get(outcomeKey) ?? 0) + 1);
                    if ((repeatedOutcomeCounts.get(outcomeKey) ?? 0) >= TOOL_LOOP_BLOCK_REPEATS) {
                        result = `No-progress stop: ${toolCallData.tool} returned the same outcome repeatedly.`;
                        break;
                    }
                    if (toolResult && toolResult.ok === true) {
                        executedTools.add(toolCallData.tool);
                    }

                    messages.push({ role: 'user', content: `[TOOL RESULT id=${toolCallData.id} tool=${toolCallData.tool}]\n${toolOutput}` });
                    messages = clampContext(messages);
                } catch (e) {
                    for (const [pendingId, pendingTool] of pendingToolCalls.entries()) {
                        messages.push({
                            role: 'user',
                            content: `[TOOL RESULT id=${pendingId} tool=${pendingTool} synthetic_error=true]\n{"error":"tool execution did not complete"}`
                        });
                    }
                    pendingToolCalls.clear();
                    messages.push({ role: 'user', content: `[TOOL ERROR]\nFailed to parse or execute tool call: ${e.message}` });
                    messages = clampContext(messages);
                    retryCount++;
                }
            } else {
                // Formatting error, remind AI of formatting
                messages.push({ role: 'user', content: `[SYSTEM] Reminder: You must either output a <tool_call> or an <artifact> to finish.` });
                messages = clampContext(messages);
                retryCount++;
            }

            if (retryCount > MAX_TOTAL_RETRIES) {
                result = 'Retry limit reached due to repeated no-progress correction cycles.';
                break;
            }
        }

        if (!artifact) {
            artifact = "Execution reached maximum iterations without generating a final artifact. Check logs.";
            result = "Timeout / Max iterations.";
        }

        const finalContent = buildArtifact(task, result, runId, nestLevel, artifact, false);
        writeArtifact(workDir, finalContent);
        console.log(`[RUNNER] ✅ Complete.`);

    } catch (err) {
        console.error(`[RUNNER] ❌ Failed: ${err.message}`);
        const finalContent = buildArtifact(task, `Error: ${err.message}`, runId, nestLevel, err.stack, true);
        writeArtifact(workDir, finalContent);
        process.exit(1);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Util
// ─────────────────────────────────────────────────────────────────────────────

async function gatewayRequest(method, path, body = null, retries = 10) {
    for (let i = 0; i <= retries; i++) {
        try {
            return await new Promise((resolve, reject) => {
                const payload = body ? JSON.stringify(body) : '';
                const options = {
                    hostname: '127.0.0.1',
                    port: parseInt(GATEWAY_PORT, 10),
                    path: path,
                    method: method,
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${API_TOKEN}`,
                        'X-Beast-Agent': 'true'
                    },
                    timeout: 30000 // 30s timeout
                };

                if (body) {
                    options.headers['Content-Length'] = Buffer.byteLength(payload);
                }

                const req = http.request(options, (res) => {
                    let data = '';
                    res.on('data', chunk => { data += chunk; });
                    res.on('end', () => {
                        try {
                            const parsed = JSON.parse(data);
                            if (res.statusCode >= 400 || parsed.error) {
                                const errMsg = parsed.error || `HTTP ${res.statusCode}: ${data}`;
                                reject(new Error(typeof errMsg === 'string' ? errMsg : JSON.stringify(errMsg)));
                            } else {
                                resolve(parsed);
                            }
                        } catch {
                            if (res.statusCode >= 400) {
                                reject(new Error(`HTTP ${res.statusCode}: ${data}`));
                            } else {
                                resolve(data); // e.g. plain text
                            }
                        }
                    });
                });

                req.on('timeout', () => {
                    req.destroy();
                    reject(new Error('Gateway request timed out'));
                });

                req.on('error', reject);
                if (body) req.write(payload);
                req.end();
            });
        } catch (err) {
            const shouldRetry = isRetryableGatewayError(err);
            if (!shouldRetry || i === retries) throw err;
            const delay = Math.min(1000 * (i + 1), 5000);
            console.log(`[RUNNER] ⚠️ Gateway unavailable (${err.message}). Retrying in ${delay / 1000}s... (${i + 1}/${retries})`);
            await new Promise(r => setTimeout(r, delay));
        }
    }
}

function buildArtifact(task, result, runId, nestLevel, content, isError = false) {
    const timestamp = new Date().toISOString();
    return `# BeastClaw Sub-Agent Artifact
---
- **Run ID:** \`${runId}\`
- **Status:** ${isError ? '❌ Failed' : '✅ Complete'}
- **Timestamp:** ${timestamp}
- **Nest Level:** ${nestLevel}
---

## Task
${task}

## Result State
${result}

## Artifact Content
${content}

---
_Generated by BeastClaw Beast-Spawn v0.1_
`;
}

function writeArtifact(workDir, content) {
    const artifactPath = path.join(workDir, 'artifact.md');
    fs.writeFileSync(artifactPath, content, 'utf-8');
    console.log(`[RUNNER] Artifact written → ${artifactPath}`);
}

main();
