
import { initDB, getThread, getRun, listRuns } from '../src/db';

async function check() {
    await initDB();
    const runs = listRuns(5);
    console.log('Recent Runs:', runs.map(r => ({ id: r.id, status: r.status, task: r.task.slice(0, 50) })));

    for (const run of runs) {
        console.log(`\n--- Run: ${run.id} (${run.status}) ---`);
        const thread = getThread(run.id);
        console.log('Thread History:');
        thread.forEach(m => {
            console.log(`[${m.role}] ${m.content.slice(0, 200)}...`);
        });
    }
}

check().catch(console.error);
