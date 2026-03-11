import { addEvent, execWrite, queryRows } from '../db';

const READ_ONLY_SQL = /^\s*(with|select|pragma)\b/i;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function ensureReadOnly(sql: string): void {
    if (!READ_ONLY_SQL.test(sql)) {
        throw new Error('Only read-only SQL is allowed (SELECT, WITH, PRAGMA).');
    }
}

function ensureIdentifier(name: string): void {
    if (!IDENTIFIER.test(name)) {
        throw new Error('Invalid identifier. Use only letters, numbers, and underscores.');
    }
}

export function dbQuery(sql: string, params?: (string | number | null)[]): unknown[] {
    ensureReadOnly(sql);
    return queryRows(sql, params);
}

export function dbTables(): Array<{ name: string; type: string }> {
    return queryRows<{ name: string; type: string }>(
        "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
    );
}

export function dbSchema(table: string): Array<{
    cid: number;
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
}> {
    ensureIdentifier(table);
    return queryRows(`PRAGMA table_info(${table})`);
}

export function dbEventAdd(
    title: string,
    details?: string,
    date?: string,
    source?: string
): { id: number; ok: true } {
    const safeTitle = (title ?? '').trim();
    if (!safeTitle) {
        throw new Error('title is required for db.event.add');
    }

    const id = addEvent({
        title: safeTitle,
        details: details?.trim() || undefined,
        date: date?.trim() || undefined,
        source: source?.trim() || 'manual',
    });

    return { id, ok: true };
}

export function dbExec(
    sql: string,
    params?: (string | number | null)[] | Record<string, unknown>
): { ok: true; rowsModified: number } {
    const safeSql = (sql ?? '').trim();
    if (!safeSql) {
        throw new Error('sql is required for db.exec');
    }
    const result = execWrite(safeSql, params);
    return { ok: true, rowsModified: result.rowsModified };
}
