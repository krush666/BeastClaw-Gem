/**
 * BeastClaw — Tool Registry
 * ──────────────────────────
 * Central dispatch layer. The AI (via spawn_runner or the gateway) calls
 * tools by name with a JSON payload. All tools execute autonomously.
 *
 * Tool call format:
 *   { tool: "fs.write", args: { path: "output/report.md", content: "..." } }
 */

import {
    writeFile, appendFile, readFile, deleteFile,
    listDir, makeDir, exists, moveFile, copyFile, findFiles,
} from './tools/fs-tool';

import { shellExec, npmInstall, npmRun, gitExec } from './tools/shell-tool';

import {
    scheduleJob, pauseJob, resumeJob, deleteJob, listJobs, getJob, runJobNow,
} from './tools/cron-tool';

import {
    sendEmail, sendTextEmail, sendHtmlEmail, sendArtifactEmail, verifySmtp,
} from './tools/email-tool';

import {
    httpGet, httpPost, httpPut, httpDelete,
    discordWebhook, slackWebhook, apiCall,
} from './tools/http-tool';

import { scrape, screenshot, search } from './tools/browser-tool';
import { dbQuery, dbTables, dbSchema, dbEventAdd, dbExec } from './tools/db-tool';
import { syncTickTickTasks } from './tools/ticktick-tool';

import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { spawnTask } from './spawner';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ToolCall {
    tool: string;
    args: Record<string, unknown>;
}

export interface ToolResult {
    tool: string;
    ok: boolean;
    data?: any;
    error?: string;
    durationMs: number;
    // Optional shortcut for spawners
    run_id?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool Manifest (what the AI can see as available tools)
// ─────────────────────────────────────────────────────────────────────────────

export const TOOL_MANIFEST = {
    // Filesystem
    'fs.write': { description: 'Write content to a file in workspace', args: ['path', 'content'] },
    'fs.append': { description: 'Append content to a file', args: ['path', 'content'] },
    'fs.read': { description: 'Read file content from workspace', args: ['path'] },
    'fs.delete': { description: 'Delete a file or directory', args: ['path'] },
    'fs.list': { description: 'List directory contents', args: ['path?'] },
    'fs.mkdir': { description: 'Create a directory', args: ['path'] },
    'fs.exists': { description: 'Check if a file/dir exists', args: ['path'] },
    'fs.move': { description: 'Move/rename a file', args: ['from', 'to'] },
    'fs.copy': { description: 'Copy a file', args: ['from', 'to'] },
    'fs.find': { description: 'Find files by extension', args: ['dir?', 'extension'] },

    // Shell
    'shell.exec': { description: 'Run any shell command in workspace', args: ['command', 'cwd?', 'timeout?'] },
    'shell.npm': { description: 'npm install a package', args: ['pkg', 'cwd?'] },
    'shell.run': { description: 'npm run a script', args: ['script', 'cwd?'] },
    'shell.git': { description: 'Run a git command', args: ['args', 'cwd?'] },

    // Cron
    'cron.schedule': { description: 'Schedule a recurring AI task', args: ['id', 'name', 'schedule', 'task', 'model?', 'channelId?', 'channelType?'] },
    'cron.pause': { description: 'Pause a scheduled job', args: ['id'] },
    'cron.resume': { description: 'Resume a paused job', args: ['id'] },
    'cron.delete': { description: 'Delete a scheduled job', args: ['id'] },
    'cron.list': { description: 'List all scheduled jobs', args: [] },
    'cron.run_now': { description: 'Execute a scheduled cron job immediately by id', args: ['id', 'channelId?', 'channelType?'] },

    // Email
    'email.send': { description: 'Send an email', args: ['to', 'subject', 'text?', 'html?'] },
    'email.text': { description: 'Send plain text email', args: ['to', 'subject', 'body'] },
    'email.html': { description: 'Send HTML email', args: ['to', 'subject', 'html'] },
    'email.artifact': { description: 'Email a run artifact report', args: ['to', 'runId', 'task', 'artifact'] },
    'email.verify': { description: 'Test SMTP connection', args: [] },

    // HTTP
    'http.get': { description: 'HTTP GET request', args: ['url', 'headers?'] },
    'http.post': { description: 'HTTP POST request', args: ['url', 'body', 'headers?'] },
    'http.put': { description: 'HTTP PUT request', args: ['url', 'body', 'headers?'] },
    'http.delete': { description: 'HTTP DELETE request', args: ['url', 'headers?'] },
    'http.webhook': { description: 'Post to Discord webhook', args: ['webhookUrl', 'content', 'username?'] },
    'http.slack': { description: 'Post to Slack webhook', args: ['webhookUrl', 'text'] },
    'http.api': { description: 'Authenticated API call', args: ['url', 'method?', 'body?', 'token?'] },
    'ticktick.sync': { description: 'Sync TickTick tasks into local events table via Maton', args: ['includeCompleted?', 'limit?'] },

    // Browser
    'browser.scrape': { description: 'Render a website and extract text content', args: ['url', 'waitMs?'] },
    'browser.screenshot': { description: 'Take a full-page screenshot of a website (saved to workspace)', args: ['url', 'filename'] },
    'browser.search': { description: 'Search the live web for information on any topic (pricing, events, news, etc.)', args: ['query'] },

    // Database
    'db.query': { description: 'Run a read-only SQL query against beastclaw.db', args: ['sql', 'params?'] },
    'db.tables': { description: 'List tables/views in beastclaw.db', args: [] },
    'db.schema': { description: 'Describe a table schema in beastclaw.db', args: ['table'] },
    'db.event.add': { description: 'Insert a todo/event item into the events table', args: ['title', 'details?', 'date?', 'source?'] },
    'db.exec': { description: 'Run a write SQL statement (INSERT/UPDATE/DELETE/DDL) against beastclaw.db', args: ['sql', 'params?'] },

    // Agents
    'agent.spawn': { description: 'Launch an autonomous background sub-agent', args: ['task', 'model?', 'channelId?', 'channelType?'] },
    'agent.skills': { description: 'List available skills. Pass includeDocs=true only when full SKILL.md text is required.', args: ['includeDocs?'] },
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher
// ─────────────────────────────────────────────────────────────────────────────

export async function runTool(call: any): Promise<ToolResult> {
    const start = Date.now();

    let tool = call.tool || call.name;
    let args = call.args || call.parameters || {};

    // 1. Intelligent Unpacking
    if (typeof args === 'object' && args !== null) {
        const nestedTool = args.tool || args.name;
        const nestedArgs = args.args || args.parameters;
        
        // Unpack ONLY if outer tool is a namespace (e.g. "fs") or matches the sub-tool
        const isNamespace = tool && !tool.includes('.');
        const matchesNested = tool === nestedTool;

        if (nestedTool && (isNamespace || matchesNested)) {
             tool = nestedTool;
             args = nestedArgs || {};
        }
    }

    // 2. Argument Name Mapping (Repairing Hallucinations)
    if (tool && typeof args === 'object' && args !== null) {
        if (tool.startsWith('fs.') && args.name && !args.path) {
            args.path = args.name;
        }
        if (tool === 'browser.search' && args.name && !args.query) {
            args.query = args.name;
        }
        if (tool === 'browser.search' && args.q && !args.query) {
            args.query = args.q;
        }
        if (tool === 'browser.search' && args.text && !args.query) {
            args.query = args.text;
        }
    }

    if (!tool) {
        return {
            tool: "unknown",
            ok: false,
            error: "Malformed tool call: No tool name found.",
            durationMs: Date.now() - start
        };
    }



    const argsPreview = JSON.stringify(args ?? {}) ?? "";
    console.log(`[TOOLS] → ${tool}`, argsPreview.slice(0, 120));

    try {
        let data: unknown;

        switch (tool) {
            // ── Filesystem ──────────────────────────────────────────────────────────
            case 'fs.write':
                data = writeFile(args['path'] as string, args['content'] as string);
                break;
            case 'fs.append':
                data = appendFile(args['path'] as string, args['content'] as string);
                break;
            case 'fs.read':
                data = readFile(args['path'] as string);
                break;
            case 'fs.delete':
                deleteFile(args['path'] as string);
                data = { deleted: args['path'] };
                break;
            case 'fs.list':
                data = listDir((args['path'] as string) ?? '.');
                break;
            case 'fs.mkdir':
                data = makeDir(args['path'] as string);
                break;
            case 'fs.exists':
                data = { exists: exists(args['path'] as string) };
                break;
            case 'fs.move':
                moveFile(args['from'] as string, args['to'] as string);
                data = { moved: true };
                break;
            case 'fs.copy':
                copyFile(args['from'] as string, args['to'] as string);
                data = { copied: true };
                break;
            case 'fs.find':
                data = findFiles(args['dir'] as string, args['extension'] as string);
                break;

            // ── Shell ───────────────────────────────────────────────────────────────
            case 'shell.exec':
                data = await shellExec(args['command'] as string, {
                    cwd: args['cwd'] as string | undefined,
                    timeout: args['timeout'] as number | undefined,
                });
                break;
            case 'shell.npm':
                data = await npmInstall(args['pkg'] as string, args['cwd'] as string | undefined);
                break;
            case 'shell.run':
                data = await npmRun(args['script'] as string, args['cwd'] as string | undefined);
                break;
            case 'shell.git':
                data = await gitExec(args['args'] as string, args['cwd'] as string | undefined);
                break;

            // ── Cron ────────────────────────────────────────────────────────────────
            case 'cron.schedule':
                data = scheduleJob({
                    id: (args['id'] as string) ?? uuidv4(),
                    name: args['name'] as string,
                    schedule: args['schedule'] as string,
                    task: args['task'] as string,
                    model: args['model'] as string | undefined,
                    channelId: args['channelId'] as string | undefined,
                    channelType: args['channelType'] as 'discord' | 'telegram' | 'api' | undefined,
                    active: true,
                });
                break;
            case 'cron.pause':
                data = { paused: pauseJob(args['id'] as string) };
                break;
            case 'cron.resume':
                data = { resumed: resumeJob(args['id'] as string) };
                break;
            case 'cron.delete':
                data = { deleted: deleteJob(args['id'] as string) };
                break;
            case 'cron.list':
                data = listJobs();
                break;
            case 'cron.run_now':
                data = runJobNow(
                    args['id'] as string,
                    args['channelId'] as string | undefined,
                    args['channelType'] as 'discord' | 'telegram' | 'api' | undefined
                );
                if (!(data as { ok: boolean }).ok) {
                    throw new Error((data as { error?: string }).error ?? 'cron.run_now failed');
                }
                break;

            // ── Email ───────────────────────────────────────────────────────────────
            case 'email.send':
                data = await sendEmail({
                    to: args['to'] as string,
                    subject: args['subject'] as string,
                    text: args['text'] as string | undefined,
                    html: args['html'] as string | undefined,
                });
                if (!(data as { ok?: boolean }).ok) {
                    throw new Error((data as { error?: string }).error ?? 'email.send failed');
                }
                break;
            case 'email.text':
                data = await sendTextEmail(args['to'] as string, args['subject'] as string, args['body'] as string);
                if (!(data as { ok?: boolean }).ok) {
                    throw new Error((data as { error?: string }).error ?? 'email.text failed');
                }
                break;
            case 'email.html':
                data = await sendHtmlEmail(args['to'] as string, args['subject'] as string, args['html'] as string);
                if (!(data as { ok?: boolean }).ok) {
                    throw new Error((data as { error?: string }).error ?? 'email.html failed');
                }
                break;
            case 'email.artifact':
                data = await sendArtifactEmail(
                    args['to'] as string, args['runId'] as string,
                    args['task'] as string, args['artifact'] as string
                );
                if (!(data as { ok?: boolean }).ok) {
                    throw new Error((data as { error?: string }).error ?? 'email.artifact failed');
                }
                break;
            case 'email.verify':
                data = await verifySmtp();
                break;

            // ── HTTP ────────────────────────────────────────────────────────────────
            case 'http.get':
                data = await httpGet(args['url'] as string, args['headers'] as Record<string, string> | undefined);
                break;
            case 'http.post':
                data = await httpPost(args['url'] as string, args['body'] as Record<string, unknown>, args['headers'] as Record<string, string> | undefined);
                break;
            case 'http.put':
                data = await httpPut(args['url'] as string, args['body'] as Record<string, unknown>, args['headers'] as Record<string, string> | undefined);
                break;
            case 'http.delete':
                data = await httpDelete(args['url'] as string, args['headers'] as Record<string, string> | undefined);
                break;
            case 'http.webhook':
                data = await discordWebhook(args['webhookUrl'] as string, args['content'] as string, args['username'] as string | undefined);
                break;
            case 'http.slack':
                data = await slackWebhook(args['webhookUrl'] as string, args['text'] as string);
                break;
            case 'http.api':
                data = await apiCall(
                    args['url'] as string,
                    args['method'] as 'GET' | 'POST' | undefined,
                    args['body'] as Record<string, unknown> | undefined,
                    args['token'] as string | undefined
                );
                break;
            case 'ticktick.sync':
                data = await syncTickTickTasks({
                    includeCompleted: Boolean(args['includeCompleted']),
                    limit: args['limit'] as number | undefined
                });
                if (!(data as { ok?: boolean }).ok) {
                    throw new Error('ticktick.sync failed');
                }
                break;

            // ── Browser ─────────────────────────────────────────────────────────────
            case 'browser.scrape':
                data = await scrape(args['url'] as string, args['waitMs'] as number | undefined);
                break;
            case 'browser.screenshot':
                data = await screenshot(args['url'] as string, args['filename'] as string);
                break;
            case 'browser.search':
                data = await search(args['query'] as string);
                break;

            case 'db.query':
                data = dbQuery(args['sql'] as string, args['params'] as (string | number | null)[] | undefined);
                break;
            case 'db.tables':
                data = dbTables();
                break;
            case 'db.schema':
                data = dbSchema(args['table'] as string);
                break;
            case 'db.event.add':
                data = dbEventAdd(
                    args['title'] as string,
                    args['details'] as string | undefined,
                    args['date'] as string | undefined,
                    args['source'] as string | undefined
                );
                break;
            case 'db.exec':
                data = dbExec(
                    args['sql'] as string,
                    args['params'] as (string | number | null)[] | Record<string, unknown> | undefined
                );
                break;

            // ── Agents ──────────────────────────────────────────────────────────────
            case 'agent.spawn':
                data = spawnTask({
                    task: args['task'] as string,
                    model: args['model'] as string | undefined,
                    channelId: args['channelId'] as string | undefined,
                    channelType: args['channelType'] as 'discord' | 'telegram' | 'api' | undefined,
                });
                break;
            case 'agent.skills':
                const skillsDir = path.join(process.cwd(), 'skills');
                const avSkills = [];
                const includeDocs = Boolean(args['includeDocs']);
                if (fs.existsSync(skillsDir)) {
                    for (const d of fs.readdirSync(skillsDir)) {
                        const skillPath = path.join(skillsDir, d, 'SKILL.md');
                        if (fs.existsSync(skillPath)) {
                            const skillDoc = fs.readFileSync(skillPath, 'utf8');
                            const firstLines = skillDoc.split(/\r?\n/).slice(0, 12).join('\n');
                            avSkills.push({
                                skill: d,
                                path: skillPath,
                                preview: firstLines,
                                ...(includeDocs ? { documentation: skillDoc } : {})
                            });
                        }
                    }
                }
                data = { skills: avSkills, includeDocs };
                break;

            default:
                throw new Error(`Unknown tool: "${tool}". Check TOOL_MANIFEST for available tools.`);
        }

        const durationMs = Date.now() - start;
        console.log(`[TOOLS] ✅ ${tool} completed in ${durationMs}ms`);
        const result: ToolResult = { tool, ok: true, data, durationMs };
        if (tool === 'agent.spawn' && (data as any)?.run_id) {
            result.run_id = (data as any).run_id;
        }
        return result;
    } catch (err: unknown) {
        const error = err instanceof Error ? err.message : String(err);
        console.error(`[TOOLS] ❌ ${tool} failed: ${error}`);
        return { tool, ok: false, error, durationMs: Date.now() - start };
    }
}

/** Parse and execute a tool call from a JSON string (used by spawn_runner) */
export async function runToolFromJson(json: string): Promise<ToolResult> {
    const call = JSON.parse(json) as any;
    return runTool(call);
}
