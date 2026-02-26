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

        // Load custom identity if available
        const identityPath = path.join(process.cwd(), 'workspace', 'identity.md');
        let customIdentity = '';
        if (fs.existsSync(identityPath)) {
            customIdentity = fs.readFileSync(identityPath, 'utf8').trim() + '\n\n';
        }

        const systemPrompt = `${customIdentity}You are BeastClaw, an autonomous technical sub-agent.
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
        const MAX_ITERATIONS = 15;

        while (iterations < MAX_ITERATIONS) {
            iterations++;
            console.log(`[RUNNER] Iteration ${iterations}...`);

            // 1. Call AI
            const aiResponse = await gatewayRequest('POST', '/chat/completions', {
                model,
                thread_id: runId,
                messages
            });

            const content = aiResponse.choices?.[0]?.message?.content ?? '[No content]';
            const displayContent = content.slice(0, 1000) + (content.length > 1000 ? '...' : '');
            displayContent.split('\n').forEach(line => {
                console.log(`[RUNNER] ${line}`);
            });
            console.log(''); // Extra newline after AI response log
            messages.push({ role: 'assistant', content });

            // 2. Check for Artifact (Finished)
            const artifactMatch = content.match(/<artifact>([\s\S]*?)<\/artifact>/i);
            if (artifactMatch) {
                artifact = artifactMatch[1].trim();
                result = 'Task complete. Artifact generated.';
                break;
            }

            // 3. Check for Tool Call
            const toolMatch = content.match(/<tool_call>([\s\S]*?)<\/tool_call>/i);
            if (toolMatch) {
                try {
                    const toolCallData = JSON.parse(toolMatch[1].trim());
                    if (toolCallData.tool === 'shell.exec' && !toolCallData.args.cwd) {
                        toolCallData.args.cwd = '.'; // Default CWD for safety
                    }
                    console.log(`[RUNNER] Executing Tool: ${toolCallData.tool}`);

                    const toolResult = await gatewayRequest('POST', '/internal/tool', toolCallData);
                    const toolOutput = JSON.stringify(toolResult, null, 2);

                    messages.push({ role: 'user', content: `[TOOL RESULT]\n${toolOutput}` });
                } catch (e) {
                    messages.push({ role: 'user', content: `[TOOL ERROR]\nFailed to parse or execute tool call: ${e.message}` });
                }
            } else {
                // Formatting error, remind AI of formatting
                messages.push({ role: 'user', content: `[SYSTEM] Reminder: You must either output a <tool_call> or an <artifact> to finish.` });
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

function gatewayRequest(method, path, body = null) {
    return new Promise((resolve, reject) => {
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

        req.on('error', reject);
        if (body) req.write(payload);
        req.end();
    });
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
