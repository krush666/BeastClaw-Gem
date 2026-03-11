/**
 * BeastClaw Database Layer
 * Uses sql.js (pure JS SQLite — no native build required) with
 * file persistence using Node.js fs.
 */

import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const DB_PATH = path.resolve(process.env.DB_PATH ?? './beastclaw.db');
const DB_VERBOSE_LOGS = (process.env.DB_VERBOSE_LOGS ?? 'false').toLowerCase() === 'true';

let db: SqlJsDatabase | null = null;

// ─────────────────────────────────────────────────────────────────────────────
// DB Init & Persistence
// ─────────────────────────────────────────────────────────────────────────────

export async function initDB(): Promise<void> {
    const SQL = await initSqlJs();

    if (fs.existsSync(DB_PATH)) {
        const fileBuffer = fs.readFileSync(DB_PATH);
        db = new SQL.Database(fileBuffer);
        console.log('[DB] Loaded existing database from:', DB_PATH);
    } else {
        db = new SQL.Database();
        console.log('[DB] Created new database at:', DB_PATH);
    }

    bootstrapSchema();
    persistDB(); // initial write
}

/** Write in-memory DB to disk */
function persistDB(): void {
    if (!db) return;
    const data = db.export();
    const buf = Buffer.from(data);
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, buf);
}

/** Auto-persist after every write operation */
function exec(sql: string, params?: Record<string, unknown>): void {
    if (!db) throw new Error('[DB] Database not initialised. Call initDB() first.');
    db.run(sql, params as Record<string, string | number | null | Uint8Array>);
    persistDB();
}

function query<T>(sql: string, params?: (string | number | null)[]): T[] {
    if (!db) throw new Error('[DB] Database not initialised. Call initDB() first.');
    const start = Date.now();
    if (DB_VERBOSE_LOGS) {
        console.log(`[DB] Executing: ${sql.slice(0, 100)}...`);
    }

    try {
        const stmt = db.prepare(sql);
        if (params) stmt.bind(params);
        const rows: T[] = [];
        while (stmt.step()) {
            rows.push(stmt.getAsObject() as unknown as T);
        }
        stmt.free();
        if (DB_VERBOSE_LOGS) {
            console.log(`[DB] Query completed in ${Date.now() - start}ms. Rows: ${rows.length}`);
        }
        return rows;
    } catch (err: any) {
        console.error(`[DB] Query Failed: ${err.message}`);
        throw err;
    }
}

function queryOne<T>(sql: string, params?: (string | number | null)[]): T | undefined {
    return query<T>(sql, params)[0];
}

// Exported read helpers (safe for tools)
export function queryRows<T>(sql: string, params?: (string | number | null)[]): T[] {
    return query<T>(sql, params);
}

export function queryOneRow<T>(sql: string, params?: (string | number | null)[]): T | undefined {
    return queryOne<T>(sql, params);
}

export function execWrite(
    sql: string,
    params?: (string | number | null)[] | Record<string, unknown>
): { rowsModified: number } {
    if (!db) throw new Error('[DB] Database not initialised. Call initDB() first.');
    const start = Date.now();
    if (DB_VERBOSE_LOGS) {
        console.log(`[DB] Executing write: ${sql.slice(0, 100)}...`);
    }
    db.run(sql, params as Record<string, string | number | null | Uint8Array>);
    const rowsModified = typeof (db as any).getRowsModified === 'function'
        ? (db as any).getRowsModified()
        : 0;
    persistDB();
    if (DB_VERBOSE_LOGS) {
        console.log(`[DB] Write completed in ${Date.now() - start}ms. Rows: ${rowsModified}`);
    }
    return { rowsModified };
}

// ─────────────────────────────────────────────────────────────────────────────
// Schema Bootstrap
// ─────────────────────────────────────────────────────────────────────────────

function bootstrapSchema(): void {
    if (!db) return;
    db.run(`
    CREATE TABLE IF NOT EXISTS spawn_runs (
      id           TEXT PRIMARY KEY,
      task         TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'pending',
      channel_id   TEXT,
      channel_type TEXT NOT NULL DEFAULT 'api',
      model        TEXT,
      result       TEXT,
      artifact     TEXT,
      error        TEXT,
      created_at   INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      updated_at   INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS thread_history (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id  TEXT NOT NULL,
      role       TEXT NOT NULL,
      content    TEXT NOT NULL,
      model      TEXT,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key        TEXT PRIMARY KEY,
      run_id     TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS documents (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT,
      source      TEXT,
      source_url  TEXT,
      tags        TEXT,
      content     TEXT NOT NULL,
      created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      updated_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT,
      email       TEXT,
      company     TEXT,
      phone       TEXT,
      category    TEXT,
      notes       TEXT,
      source      TEXT,
      created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      updated_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS facts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      key         TEXT NOT NULL,
      value       TEXT NOT NULL,
      source      TEXT,
      confidence  REAL,
      updated_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE TABLE IF NOT EXISTS events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT NOT NULL,
      details     TEXT,
      date        TEXT,
      source      TEXT,
      created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now')),
      updated_at  INTEGER NOT NULL DEFAULT (strftime('%s','now'))
    );

    CREATE INDEX IF NOT EXISTS idx_spawn_status  ON spawn_runs(status);
    CREATE INDEX IF NOT EXISTS idx_spawn_channel ON spawn_runs(channel_id);
    CREATE INDEX IF NOT EXISTS idx_thread_id     ON thread_history(thread_id);
    CREATE INDEX IF NOT EXISTS idx_documents_tags ON documents(tags);
    CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email);
    CREATE INDEX IF NOT EXISTS idx_facts_key ON facts(key);
    CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);
  `);

    // Backward-compatible migrations for contacts
    try { db.run('ALTER TABLE contacts ADD COLUMN phone TEXT'); } catch { /* ignore */ }
    try { db.run('ALTER TABLE contacts ADD COLUMN category TEXT'); } catch { /* ignore */ }
    console.log('[DB] Schema bootstrapped.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Spawn Run Operations
// ─────────────────────────────────────────────────────────────────────────────

export interface SpawnRun {
    id: string;
    task: string;
    status: 'pending' | 'running' | 'complete' | 'failed';
    channel_id?: string;
    channel_type: 'discord' | 'telegram' | 'api';
    model?: string;
    result?: string;
    artifact?: string;
    error?: string;
    created_at: number;
    updated_at: number;
}

export function createRun(run: Omit<SpawnRun, 'created_at' | 'updated_at'>): void {
    exec(
        `INSERT INTO spawn_runs (id, task, status, channel_id, channel_type, model)
     VALUES (:id, :task, :status, :channel_id, :channel_type, :model)`,
        {
            ':id': run.id,
            ':task': run.task,
            ':status': run.status,
            ':channel_id': run.channel_id ?? null,
            ':channel_type': run.channel_type,
            ':model': run.model ?? null,
        } as Record<string, unknown>
    );
}

export function updateRun(
    id: string,
    fields: Partial<Pick<SpawnRun, 'status' | 'result' | 'artifact' | 'error'>>
): void {
    const sets = Object.keys(fields).map(k => `${k} = :${k}`).join(', ');
    const params: Record<string, unknown> = { ...fields, ':id': id };
    // prefix field keys with ':'
    const prefixed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
        prefixed[k.startsWith(':') ? k : `:${k}`] = v;
    }
    exec(
        `UPDATE spawn_runs SET ${sets}, updated_at = strftime('%s','now') WHERE id = :id`,
        prefixed as Record<string, unknown>
    );
}

export function getRun(id: string): SpawnRun | undefined {
    return queryOne<SpawnRun>('SELECT * FROM spawn_runs WHERE id = ?', [id]);
}

export function listRuns(limit = 20): SpawnRun[] {
    return query<SpawnRun>('SELECT * FROM spawn_runs ORDER BY created_at DESC LIMIT ?', [limit]);
}

// ─────────────────────────────────────────────────────────────────────────────
// Thread History Operations
// ─────────────────────────────────────────────────────────────────────────────

export interface ThreadMessage {
    id?: number;
    thread_id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    model?: string;
    created_at?: number;
}

export interface DocumentInsert {
    title?: string;
    source?: string;
    source_url?: string;
    tags?: string;
    content: string;
}

export interface EventInsert {
    title: string;
    details?: string;
    date?: string;
    source?: string;
}

export function addDocument(doc: DocumentInsert): number {
    exec(
        `INSERT INTO documents (title, source, source_url, tags, content)
     VALUES (:title, :source, :source_url, :tags, :content)`,
        {
            ':title': doc.title ?? null,
            ':source': doc.source ?? null,
            ':source_url': doc.source_url ?? null,
            ':tags': doc.tags ?? null,
            ':content': doc.content,
        } as Record<string, unknown>
    );
    const row = queryOneRow<{ id: number }>('SELECT last_insert_rowid() as id');
    return row?.id ?? 0;
}

export function addEvent(event: EventInsert): number {
    exec(
        `INSERT INTO events (title, details, date, source)
     VALUES (:title, :details, :date, :source)`,
        {
            ':title': event.title,
            ':details': event.details ?? null,
            ':date': event.date ?? null,
            ':source': event.source ?? null,
        } as Record<string, unknown>
    );
    const row = queryOneRow<{ id: number }>('SELECT last_insert_rowid() as id');
    return row?.id ?? 0;
}

export function appendMessage(msg: Omit<ThreadMessage, 'id' | 'created_at'>): void {
    exec(
        `INSERT INTO thread_history (thread_id, role, content, model)
     VALUES (:thread_id, :role, :content, :model)`,
        {
            ':thread_id': msg.thread_id,
            ':role': msg.role,
            ':content': msg.content,
            ':model': msg.model ?? null,
        } as Record<string, unknown>
    );
}

export function getThread(thread_id: string, limit = 50): ThreadMessage[] {
    return query<ThreadMessage>(
        'SELECT * FROM thread_history WHERE thread_id = ? ORDER BY id ASC LIMIT ?',
        [thread_id, limit]
    );
}

export function getThreadSince(thread_id: string, afterId: number, limit = 50): ThreadMessage[] {
    return query<ThreadMessage>(
        'SELECT * FROM thread_history WHERE thread_id = ? AND id > ? ORDER BY id ASC LIMIT ?',
        [thread_id, afterId, limit]
    );
}

export function clearThread(thread_id: string): void {
    exec('DELETE FROM thread_history WHERE thread_id = ?', { ':thread_id': thread_id } as Record<string, unknown>);
}

// ─────────────────────────────────────────────────────────────────────────────
// Idempotency Key Operations
// ─────────────────────────────────────────────────────────────────────────────

export function setIdempotencyKey(key: string, run_id: string): void {
    exec(
        'INSERT OR IGNORE INTO idempotency_keys (key, run_id) VALUES (:key, :run_id)',
        { ':key': key, ':run_id': run_id } as Record<string, unknown>
    );
}

export function getIdempotencyKey(key: string): string | undefined {
    const row = queryOne<{ run_id: string }>(
        'SELECT run_id FROM idempotency_keys WHERE key = ?',
        [key]
    );
    return row?.run_id;
}

// ─────────────────────────────────────────────────────────────────────────────
// Standalone init
// ─────────────────────────────────────────────────────────────────────────────

if (require.main === module) {
    initDB().then(() => console.log('[DB] Init complete.'));
}
