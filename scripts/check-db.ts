
import { initDB, queryRows } from '../src/db';

async function check() {
    await initDB();
    const tables = queryRows("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    console.log('Tables:', tables);

    for (const table of (tables as any)) {
        const count = queryRows(`SELECT count(*) as c FROM ${table.name}`);
        console.log(`Table ${table.name}:`, count);
    }
}

check().catch(console.error);
