/**
 * BeastClaw — Shell Tool
 * ────────────────────────
 * Execute any shell command inside the workspace directory.
 * Security model: CWD is locked to WORKSPACE_PATH.
 * No approval. No whitelist. This is BeastClaw.
 */

import { exec, execSync } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import dotenv from 'dotenv';

dotenv.config();

const execAsync = promisify(exec);
const WORKSPACE = path.resolve(process.env.WORKSPACE_PATH ?? './workspace');
const IS_WINDOWS = process.platform === 'win32';

export interface ShellResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    command: string;
    durationMs: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Async Shell Execution
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run any shell command inside the workspace directory.
 * On Windows: runs in PowerShell. On Linux: runs in bash.
 * Returns stdout, stderr, exit code, and duration.
 */
export async function shellExec(
    command: string,
    options: { cwd?: string; timeout?: number; env?: Record<string, string> } = {}
): Promise<ShellResult> {
    const cwd = options.cwd
        ? path.resolve(WORKSPACE, options.cwd)
        : WORKSPACE;

    // Enforce workspace boundary for explicit cwd
    if (!cwd.startsWith(WORKSPACE)) {
        throw new Error(`[SHELL] Working directory "${cwd}" is outside workspace.`);
    }

    const start = Date.now();
    const shell = IS_WINDOWS ? 'powershell.exe' : '/bin/bash';
    const shellFlag = IS_WINDOWS ? '-Command' : '-c';

    console.log(`[SHELL] exec: ${command}`);
    console.log(`[SHELL] cwd:  ${cwd}`);

    try {
        const { stdout, stderr } = await execAsync(command, {
            cwd,
            shell: IS_WINDOWS ? 'powershell.exe' : '/bin/bash',
            env: { ...process.env, ...(options.env ?? {}) },
            timeout: options.timeout ?? 120_000, // 2 min default
            maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        });
        return {
            stdout: stdout.trim(),
            stderr: stderr.trim(),
            exitCode: 0,
            command,
            durationMs: Date.now() - start,
        };
    } catch (err: unknown) {
        const e = err as { stdout?: string; stderr?: string; code?: number; message?: string };
        return {
            stdout: (e.stdout ?? '').trim(),
            stderr: (e.stderr ?? e.message ?? '').trim(),
            exitCode: e.code ?? 1,
            command,
            durationMs: Date.now() - start,
        };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Sync version (for quick one-liners in scripts)
// ─────────────────────────────────────────────────────────────────────────────

export function shellSync(command: string, cwd?: string): string {
    const workDir = cwd ? path.resolve(WORKSPACE, cwd) : WORKSPACE;
    if (!workDir.startsWith(WORKSPACE)) {
        throw new Error(`[SHELL] CWD outside workspace blocked.`);
    }
    return execSync(command, {
        cwd: workDir,
        encoding: 'utf-8',
        shell: IS_WINDOWS ? 'powershell.exe' : '/bin/bash',
        env: process.env as Record<string, string>,
    }).trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Common convenience wrappers
// ─────────────────────────────────────────────────────────────────────────────

/** npm install in workspace */
export async function npmInstall(pkg: string, cwd = '.'): Promise<ShellResult> {
    return shellExec(`npm install ${pkg}`, { cwd });
}

/** Run an npm script in workspace */
export async function npmRun(script: string, cwd = '.'): Promise<ShellResult> {
    return shellExec(`npm run ${script}`, { cwd });
}

/** Git operations in workspace */
export async function gitExec(args: string, cwd = '.'): Promise<ShellResult> {
    return shellExec(`git ${args}`, { cwd });
}
