import { addEvent, queryRows } from '../db';
import { apiCall } from './http-tool';

type TickTickTask = {
    id?: string;
    title?: string;
    content?: string;
    dueDate?: string;
    startDate?: string;
    projectId?: string;
    status?: number;
    priority?: number;
    tags?: string[];
};

type TickTickProject = {
    id?: string;
    projectId?: string;
};

function toIsoDate(input?: string): string | undefined {
    if (!input) return undefined;
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return undefined;
    return d.toISOString();
}

function taskSourceId(task: TickTickTask): string | null {
    const id = String(task.id ?? '').trim();
    return id ? `ticktick:${id}` : null;
}

function taskDetails(task: TickTickTask): string {
    const parts: string[] = [];
    if (task.content) parts.push(task.content.trim());
    if (typeof task.priority === 'number') parts.push(`priority=${task.priority}`);
    if (Array.isArray(task.tags) && task.tags.length > 0) parts.push(`tags=${task.tags.join(',')}`);
    return parts.filter(Boolean).join('\n');
}

function extractProjects(raw: unknown): TickTickProject[] {
    if (Array.isArray(raw)) return raw as TickTickProject[];
    if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        if (Array.isArray(obj['projects'])) return obj['projects'] as TickTickProject[];
        if (Array.isArray(obj['data'])) return obj['data'] as TickTickProject[];
    }
    return [];
}

function extractTasks(raw: unknown): TickTickTask[] {
    if (Array.isArray(raw)) return raw as TickTickTask[];
    if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        if (Array.isArray(obj['tasks'])) return obj['tasks'] as TickTickTask[];
        if (obj['project'] && typeof obj['project'] === 'object') {
            const p = obj['project'] as Record<string, unknown>;
            if (Array.isArray(p['tasks'])) return p['tasks'] as TickTickTask[];
        }
        if (obj['data'] && typeof obj['data'] === 'object') {
            const d = obj['data'] as Record<string, unknown>;
            if (Array.isArray(d['tasks'])) return d['tasks'] as TickTickTask[];
        }
    }
    return [];
}

export async function syncTickTickTasks(opts?: {
    includeCompleted?: boolean;
    limit?: number;
}): Promise<{
    ok: boolean;
    fetched: number;
    inserted: number;
    skipped: number;
    completedSkipped: number;
    errors: string[];
}> {
    const includeCompleted = Boolean(opts?.includeCompleted);
    const limit = Math.max(1, Math.min(5000, Number(opts?.limit ?? 500)));
    const errors: string[] = [];

    const conn = await apiCall('https://ctrl.maton.ai/connections?app=ticktick&status=ACTIVE', 'GET');
    if (!conn.ok) {
        return {
            ok: false,
            fetched: 0,
            inserted: 0,
            skipped: 0,
            completedSkipped: 0,
            errors: [`No active TickTick connection: status=${conn.status}`],
        };
    }

    const projectsRes = await apiCall('https://gateway.maton.ai/ticktick/open/v1/project', 'GET');
    if (!projectsRes.ok) {
        return {
            ok: false,
            fetched: 0,
            inserted: 0,
            skipped: 0,
            completedSkipped: 0,
            errors: [`Failed to list TickTick projects: status=${projectsRes.status}`],
        };
    }

    const projects = extractProjects(projectsRes.data);
    const allTasks: TickTickTask[] = [];

    for (const p of projects) {
        const projectId = String(p.id ?? p.projectId ?? '').trim();
        if (!projectId) continue;
        const dataRes = await apiCall(`https://gateway.maton.ai/ticktick/open/v1/project/${projectId}/data`, 'GET');
        if (!dataRes.ok) {
            errors.push(`project ${projectId}: status=${dataRes.status}`);
            continue;
        }
        const tasks = extractTasks(dataRes.data);
        allTasks.push(...tasks);
        if (allTasks.length >= limit) break;
    }

    let inserted = 0;
    let skipped = 0;
    let completedSkipped = 0;
    const cappedTasks = allTasks.slice(0, limit);

    for (const task of cappedTasks) {
        if (!includeCompleted && Number(task.status ?? 0) === 2) {
            completedSkipped++;
            continue;
        }
        const title = String(task.title ?? '').trim();
        if (!title) {
            skipped++;
            continue;
        }

        const source = taskSourceId(task);
        if (!source) {
            skipped++;
            continue;
        }

        const existing = queryRows<{ id: number }>('SELECT id FROM events WHERE source = ? LIMIT 1', [source]);
        if (existing.length > 0) {
            skipped++;
            continue;
        }

        addEvent({
            title,
            details: taskDetails(task),
            date: toIsoDate(task.dueDate) ?? toIsoDate(task.startDate),
            source,
        });
        inserted++;
    }

    return {
        ok: true,
        fetched: cappedTasks.length,
        inserted,
        skipped,
        completedSkipped,
        errors,
    };
}

