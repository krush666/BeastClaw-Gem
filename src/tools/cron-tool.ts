/**
 * BeastClaw — Cron Scheduler Tool
 * ─────────────────────────────────
 * Schedule recurring AI tasks (cron expressions).
 * Persisted to workspace/cron-jobs.json so schedules survive restarts.
 * No approval required. Beast Mode.
 */

import cron from 'node-cron';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const WORKSPACE = path.resolve(process.env.WORKSPACE_PATH ?? './workspace');
const CRON_DB = path.join(WORKSPACE, 'cron-jobs.json');

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface CronJob {
    id: string;
    name: string;
    schedule: string;       // Standard cron expression e.g. "0 9 * * 1-5"
    task: string;           // The task description to spawn
    model?: string;
    channelId?: string;
    channelType?: 'discord' | 'telegram' | 'api';
    active: boolean;
    createdAt: string;
    lastRun?: string;
    runCount: number;
}

// In-memory registry of live cron instances
const liveJobs = new Map<string, ReturnType<typeof cron.schedule>>();

// ─────────────────────────────────────────────────────────────────────────────
// Persistence
// ─────────────────────────────────────────────────────────────────────────────

function loadJobs(): CronJob[] {
    fs.mkdirSync(WORKSPACE, { recursive: true });
    if (!fs.existsSync(CRON_DB)) return [];
    try {
        return JSON.parse(fs.readFileSync(CRON_DB, 'utf-8')) as CronJob[];
    } catch {
        return [];
    }
}

function saveJobs(jobs: CronJob[]): void {
    fs.mkdirSync(WORKSPACE, { recursive: true });
    fs.writeFileSync(CRON_DB, JSON.stringify(jobs, null, 2), 'utf-8');
}

// ─────────────────────────────────────────────────────────────────────────────
// Spawn callback — deferred import to avoid circular deps
// ─────────────────────────────────────────────────────────────────────────────

type SpawnFn = (task: string, channelId?: string, channelType?: string, model?: string) => string;
let _spawnFn: SpawnFn | null = null;

export function registerSpawnFn(fn: SpawnFn): void {
    _spawnFn = fn;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Schedule a recurring AI task.
 * Returns the job ID.
 */
export function scheduleJob(options: Omit<CronJob, 'createdAt' | 'runCount'>): CronJob {
    const { id, name, schedule, task, model, channelId, channelType, active } = options;

    if (!cron.validate(schedule)) {
        throw new Error(`Invalid cron expression: "${schedule}". Use standard 5/6-part cron syntax.`);
    }

    const job: CronJob = {
        id,
        name,
        schedule,
        task,
        model,
        channelId,
        channelType,
        active,
        createdAt: new Date().toISOString(),
        runCount: 0,
    };

    const jobs = loadJobs().filter(j => j.id !== id);
    jobs.push(job);
    saveJobs(jobs);

    if (active) {
        _activateJob(job);
    }

    console.log(`[CRON] ⏰ Scheduled: "${name}" | ${schedule} | ID: ${id}`);
    return job;
}

function _activateJob(job: CronJob): void {
    if (liveJobs.has(job.id)) {
        liveJobs.get(job.id)?.stop();
    }

    const task = cron.schedule(job.schedule, async () => {
        console.log(`[CRON] 🔥 Firing: "${job.name}" (${job.id})`);

        // Update runCount + lastRun
        const jobs = loadJobs();
        const idx = jobs.findIndex(j => j.id === job.id);
        if (idx !== -1) {
            jobs[idx]!.lastRun = new Date().toISOString();
            jobs[idx]!.runCount = (jobs[idx]!.runCount ?? 0) + 1;
            saveJobs(jobs);
        }

        // Spawn the task
        if (_spawnFn) {
            const run_id = _spawnFn(job.task, job.channelId, job.channelType, job.model);
            console.log(`[CRON] Spawned run_id=${run_id} for job "${job.name}"`);
        } else {
            console.warn(`[CRON] No spawn function registered. Task not executed.`);
        }
    });

    liveJobs.set(job.id, task);
}

/** Pause a job without deleting it. */
export function pauseJob(id: string): boolean {
    const live = liveJobs.get(id);
    if (live) { live.stop(); liveJobs.delete(id); }

    const jobs = loadJobs();
    const job = jobs.find(j => j.id === id);
    if (job) { job.active = false; saveJobs(jobs); return true; }
    return false;
}

/** Resume a paused job. */
export function resumeJob(id: string): boolean {
    const jobs = loadJobs();
    const job = jobs.find(j => j.id === id);
    if (!job) return false;
    job.active = true;
    saveJobs(jobs);
    _activateJob(job);
    return true;
}

/** Delete a job permanently. */
export function deleteJob(id: string): boolean {
    const live = liveJobs.get(id);
    if (live) { live.stop(); liveJobs.delete(id); }
    const jobs = loadJobs().filter(j => j.id !== id);
    saveJobs(jobs);
    return true;
}

/** List all scheduled jobs. */
export function listJobs(): CronJob[] {
    return loadJobs();
}

/** Get one job by ID. */
export function getJob(id: string): CronJob | undefined {
    return loadJobs().find(j => j.id === id);
}

/** Execute a cron job immediately (without waiting for schedule). */
export function runJobNow(
    id: string,
    channelIdOverride?: string,
    channelTypeOverride?: 'discord' | 'telegram' | 'api'
): { ok: boolean; run_id?: string; error?: string } {
    const job = getJob(id);
    if (!job) {
        return { ok: false, error: `Cron job not found: ${id}` };
    }
    if (!_spawnFn) {
        return { ok: false, error: 'No spawn function registered. Task not executed.' };
    }

    const runChannelId = channelIdOverride ?? job.channelId;
    const runChannelType = channelTypeOverride ?? job.channelType;
    const run_id = _spawnFn(job.task, runChannelId, runChannelType, job.model);

    // Update runCount + lastRun for consistency with scheduled execution
    const jobs = loadJobs();
    const idx = jobs.findIndex(j => j.id === id);
    if (idx !== -1) {
        jobs[idx]!.lastRun = new Date().toISOString();
        jobs[idx]!.runCount = (jobs[idx]!.runCount ?? 0) + 1;
        saveJobs(jobs);
    }

    console.log(`[CRON] ⚡ Manual run: "${job.name}" (${job.id}) -> ${run_id}`);
    return { ok: true, run_id };
}

/**
 * Boot all persisted active jobs on server startup.
 * Call this once when the server starts.
 */
export function bootCronJobs(): void {
    const jobs = loadJobs();
    let count = 0;
    for (const job of jobs) {
        if (job.active) {
            try {
                _activateJob(job);
                count++;
            } catch (err: unknown) {
                console.error(`[CRON] Failed to boot job "${job.name}": ${err}`);
            }
        }
    }
    console.log(`[CRON] Booted ${count} persisted jobs from ${CRON_DB}`);
}
