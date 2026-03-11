
import { initDB, queryRows } from '../src/db';

async function check() {
    await initDB();
    const messages = queryRows(
        "SELECT * FROM thread_history ORDER BY id DESC LIMIT 20"
    );
    console.log('Latest Messages:');
    (messages as any[]).forEach(m => {
        console.log(`\n[ID: ${m.id}] [Thread: ${m.thread_id}] [Role: ${m.role}]`);
        console.log(`Content: ${m.content.slice(0, 500)}`);
    });
}

check().catch(console.error);
