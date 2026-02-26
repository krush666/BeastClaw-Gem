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

function jail(target: string): string {
    const resolved = path.resolve(WORKSPACE, target);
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
    function walk(current: string) {
        if (!fs.existsSync(current)) return;
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith(extension)) results.push(path.relative(WORKSPACE, full));
        }
    }
    walk(abs);
    return results;
}

export const WORKSPACE_PATH = WORKSPACE;
