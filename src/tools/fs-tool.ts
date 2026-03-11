/**
 * BeastClaw — Filesystem Tool
 * ────────────────────────────
 * Full read/write/delete/list operations.
 * Security model: workspace boundary jail (cannot escape WORKSPACE_PATH).
 * No command whitelist — anything goes INSIDE the workspace.
 */

import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const WORKSPACE = path.resolve(process.env.WORKSPACE_PATH ?? './workspace');

// ─────────────────────────────────────────────────────────────────────────────
// Boundary Enforcement — the ONLY security rule
// ─────────────────────────────────────────────────────────────────────────────

function jail(target: any): string {
    if (!target || typeof target !== 'string') {
        throw new Error(`[FS] Error: Missing or invalid path argument. Received: "${target}"`);
    }

    // LLMs often prepend 'workspace/' redundantly because we tell them that's where the files are.
    // If the target starts with 'workspace' and the WORKSPACE path ends with 'workspace', strip it.
    let normalisedTarget = target.trim();
    const workspaceBasename = path.basename(WORKSPACE);

    if (normalisedTarget.startsWith(workspaceBasename + '/') || normalisedTarget.startsWith(workspaceBasename + '\\')) {
        normalisedTarget = normalisedTarget.substring(workspaceBasename.length + 1);
    } else if (normalisedTarget === workspaceBasename) {
        normalisedTarget = '.';
    }

    const resolved = path.resolve(WORKSPACE, normalisedTarget);
    if (!resolved.startsWith(WORKSPACE)) {
        throw new Error(`[FS] Path escape attempt blocked: "${target}" → "${resolved}"`);
    }
    return resolved;
}

// ─────────────────────────────────────────────────────────────────────────────
// Operations
// ─────────────────────────────────────────────────────────────────────────────

/** Write (or overwrite) a file. Creates parent dirs automatically. */
export function writeFile(relativePath: string, content: string): string {
    const abs = jail(relativePath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
    return abs;
}

/** Append to a file. Creates it if it doesn't exist. */
export function appendFile(relativePath: string, content: string): string {
    const abs = jail(relativePath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.appendFileSync(abs, content, 'utf-8');
    return abs;
}

/** Read a file and return its content. */
export function readFile(relativePath: string): string {
    const abs = jail(relativePath);
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
        const entries = fs.readdirSync(abs, { withFileTypes: true }).slice(0, 120);
        const lines = entries.map(e => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`);
        return [
            `[FS] "${relativePath}" is a directory, not a file.`,
            `Use fs.list for directory traversal.`,
            `Directory preview (${lines.length} entries):`,
            ...lines
        ].join('\n');
    }
    return fs.readFileSync(abs, 'utf-8');
}

/** Delete a file or empty directory. */
export function deleteFile(relativePath: string): void {
    const abs = jail(relativePath);
    fs.rmSync(abs, { recursive: true, force: true });
}

/** List directory contents. */
export function listDir(relativePath = '.'): Array<{
    name: string; type: 'file' | 'dir'; size?: number;
}> {
    const abs = jail(relativePath);
    if (!fs.existsSync(abs)) return [];
    const entries = fs.readdirSync(abs, { withFileTypes: true });
    return entries.map(e => ({
        name: e.name,
        type: e.isDirectory() ? 'dir' : 'file',
        size: e.isFile() ? fs.statSync(path.join(abs, e.name)).size : undefined,
    }));
}

/** Create a directory (recursive). */
export function makeDir(relativePath: string): string {
    const abs = jail(relativePath);
    fs.mkdirSync(abs, { recursive: true });
    return abs;
}

/** Check if a path exists inside the workspace. */
export function exists(relativePath: string): boolean {
    try {
        return fs.existsSync(jail(relativePath));
    } catch {
        return false;
    }
}

/** Move/rename a file within the workspace. */
export function moveFile(from: string, to: string): void {
    const absFrom = jail(from);
    const absTo = jail(to);
    fs.mkdirSync(path.dirname(absTo), { recursive: true });
    fs.renameSync(absFrom, absTo);
}

/** Copy a file within the workspace. */
export function copyFile(from: string, to: string): void {
    const absFrom = jail(from);
    const absTo = jail(to);
    fs.mkdirSync(path.dirname(absTo), { recursive: true });
    fs.copyFileSync(absFrom, absTo);
}

/** Search for files matching a pattern in the workspace. */
export function findFiles(dir = '.', extension: string): string[] {
    const abs = jail(dir);
    const results: string[] = [];
    const denylist = ['node_modules', '.git', '.next', 'dist', 'build', '.astro'];

    function walk(current: string) {
        if (!fs.existsSync(current)) return;
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (denylist.includes(entry.name)) continue;
                walk(path.join(current, entry.name));
            } else if (entry.name.endsWith(extension)) {
                results.push(path.relative(WORKSPACE, path.join(current, entry.name)));
            }
        }
    }
    walk(abs);
    return results;
}

export const WORKSPACE_PATH = WORKSPACE;
