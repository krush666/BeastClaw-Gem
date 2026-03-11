import { v4 as uuidv4 } from 'uuid';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { createRun, updateRun, appendMessage } from './db';
import { announceResult } from './announce';

dotenv.config();

const WORKSPACE_PATH = path.resolve(process.env.WORKSPACE_PATH ?? './workspace');
const MAX_NEST_LEVEL = 3;
const IS_WINDOWS = process.platform === 'win32';
const TMP_RETENTION_HOURS = Math.max(1, parseInt(process.env.TMP_RETENTION_HOURS ?? '48', 10));

// Use the same node binary that is running this process — guaranteed to exist on both platforms
const NODE_BIN = process.execPath;

// Cross-platform shell whitelist (Unix tools + Windows equivalents)
const SHELL_WHITELIST = (
    process.env.SHELL_WHITELIST ??
    'npm,node,npx,cat,ls,grep,find,echo,dir,type,where'
)
    .split(',')
    .map(c => c.trim());

// Active process registry (in-memory for current runtime)
const activeProcesses = new Map<string, ChildProcess>();

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface SpawnOptions {
    task: string;
    channelId?: string;
    channelType?: 'discord' | 'telegram' | 'api';
    model?: string;
    idempotencyKey?: string;
    nestLevel?: number;
}

export interface SpawnResult {
    run_id: string;
    status: 'queued';
}

// ─────────────────────────────────────────────────────────────────────────────
// Core Spawn Function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Spawns a non-blocking background sub-agent task.
 * Returns the run_id immediately; executes in the background via Global Lane.
 */
export function spawnTask(options: SpawnOptions): SpawnResult {
    const {
        task,
        channelId,
        channelType = 'api',
        model = process.env.SUB_AGENT_MODEL ?? 'openai/gpt-oss-120b',
        nestLevel = 0,
    } = options;

    if (nestLevel > MAX_NEST_LEVEL) {
        throw new Error(`Max nesting level (${MAX_NEST_LEVEL}) exceeded.`);
    }

    const run_id = uuidv4();

    // Register run in SQLite immediately
    createRun({
        id: run_id,
        task,
        status: 'pending',
        channel_id: channelId,
        channel_type: channelType,
        model,
    });

    // Log initial system message for this run's thread
    appendMessage({
        thread_id: run_id,
        role: 'system',
        content: `BeastClaw Beast-Spawn initialised. Task: ${task}`,
        model,
    });

    // Fire-and-forget into the Global Lane
    setImmediate(() => runTask(run_id, task, model, channelId, channelType, nestLevel));

    console.log(`[SPAWNER] Task queued → run_id: ${run_id}`);
    return { run_id, status: 'queued' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Task Execution (Global Lane)
// ─────────────────────────────────────────────────────────────────────────────

async function runTask(
    run_id: string,
    task: string,
    model: string,
    channelId?: string,
    channelType?: string,
    nestLevel = 0
): Promise<void> {
    const workDir = path.join(WORKSPACE_PATH, 'tmp', run_id);
    fs.mkdirSync(workDir, { recursive: true });

    updateRun(run_id, { status: 'running' });
    console.log(`[SPAWNER] Running task: ${run_id} | Level: ${nestLevel}`);

    try {
        // Build the spawn runner script path — normalise for OS
        const runnerScript = path.resolve(
            path.join('.', 'skills', 'spawn', 'spawn_runner.js')
        );

        if (!fs.existsSync(runnerScript)) {
            throw new Error(`spawn_runner.js not found at: ${runnerScript}`);
        }

        if (!SHELL_WHITELIST.includes('node')) {
            throw new Error('Shell command "node" not in SHELL_WHITELIST.');
        }

        // Use process.execPath so we always invoke the exact same node binary
        // regardless of PATH differences between Windows and Linux.
        console.log(`[SPAWNER] Spawning: ${NODE_BIN} ${runnerScript}`);
        console.log(`[SPAWNER] Env: BEAST_RUN_ID=${run_id}, BEAST_TASK="${task.slice(0, 50)}..."`);

        const child = spawn(NODE_BIN, [runnerScript], {
            env: {
                ...process.env,
                BEAST_TASK: task,
                BEAST_RUN_ID: run_id,
                BEAST_MODEL: model,
                BEAST_CHANNEL_ID: channelId ?? '',
                BEAST_CHANNEL_TYPE: channelType,
                WORKSPACE_PATH: WORKSPACE_PATH, // Pass absolute path
                // Normalise path separators in env var for safety
                BEAST_WORK_DIR: workDir.split(path.sep).join('/'),
                BEAST_NEST_LEVEL: String(nestLevel),
            },
            cwd: workDir,
            stdio: ['pipe', 'pipe', 'pipe'],
            // Do NOT use 'shell: true' — we control the binary directly
            shell: false,
        });

        child.on('spawn', () => {
            console.log(`[SPAWNER] Process spawned successfully: ${run_id.slice(0, 8)}`);
        });

        child.on('error', (err) => {
            console.error(`[SPAWNER] Process spawn error: ${err.message}`);
        });

        activeProcesses.set(run_id, child);

        let stdout = '';
        let stderr = '';

        child.stdout?.on('data', (d: Buffer) => {
            stdout += d.toString();
            process.stdout.write(`[${run_id.slice(0, 8)}] ${d.toString()}`);
        });

        child.stderr?.on('data', (d: Buffer) => {
            stderr += d.toString();
            process.stderr.write(`[${run_id.slice(0, 8)}] ERR: ${d.toString()}`);
        });

        await new Promise<void>((resolve, reject) => {
            child.on('close', code => {
                activeProcesses.delete(run_id);
                if (code === 0) resolve();
                else reject(new Error(`Process exited with code ${code}\n${stderr}`));
            });
            child.on('error', reject);
        });

        // Check for artifact file written by runner
        const artifactPath = path.join(workDir, 'artifact.md');
        const artifact = fs.existsSync(artifactPath) ? fs.readFileSync(artifactPath, 'utf-8') : undefined;

        updateRun(run_id, { status: 'complete', result: stdout.trim(), artifact });

        appendMessage({ thread_id: run_id, role: 'assistant', content: stdout.trim(), model });

        // Announce result back to originating channel
        await announceResult({ run_id, task, result: stdout.trim(), artifact, channelId, channelType });

        console.log(`[SPAWNER] ✅ Complete: ${run_id}`);
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        updateRun(run_id, { status: 'failed', error: message });
        await announceResult({ run_id, task, error: message, channelId, channelType });
        console.error(`[SPAWNER] ❌ Failed: ${run_id} →`, message);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Utility: Get active process count
// ─────────────────────────────────────────────────────────────────────────────

export function getActiveCount(): number {
    return activeProcesses.size;
}

export function killRun(run_id: string): boolean {
    const proc = activeProcesses.get(run_id);
    if (proc) {
        if (IS_WINDOWS) {
            // SIGTERM is not supported on Windows — use taskkill instead
            try {
                spawn('taskkill', ['/pid', String(proc.pid), '/f', '/t'], { shell: false });
            } catch { /* best effort */ }
        } else {
            proc.kill('SIGTERM');
        }
        activeProcesses.delete(run_id);
        updateRun(run_id, { status: 'failed', error: 'Killed by user.' });
        return true;
    }
    return false;
}

export function cleanupStaleTmpRuns(retentionHours = TMP_RETENTION_HOURS): { scanned: number; deleted: number } {
    const tmpRoot = path.join(WORKSPACE_PATH, 'tmp');
    if (!fs.existsSync(tmpRoot)) return { scanned: 0, deleted: 0 };

    const cutoffMs = Date.now() - retentionHours * 60 * 60 * 1000;
    let scanned = 0;
    let deleted = 0;

    for (const entry of fs.readdirSync(tmpRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        scanned++;

        const runId = entry.name;
        if (activeProcesses.has(runId)) continue;

        const runDir = path.join(tmpRoot, runId);
        let mtimeMs = 0;
        try {
            mtimeMs = fs.statSync(runDir).mtimeMs;
        } catch {
            continue;
        }

        if (mtimeMs >= cutoffMs) continue;

        try {
            fs.rmSync(runDir, { recursive: true, force: true });
            deleted++;
            console.log(`[SPAWNER] Cleanup deleted stale tmp run folder: ${runId}`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn(`[SPAWNER] Cleanup failed for ${runId}: ${msg}`);
        }
    }

    return { scanned, deleted };
}
