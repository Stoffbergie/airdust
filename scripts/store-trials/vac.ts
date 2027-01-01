import { DatabaseSync } from "node:sqlite"; import * as FS from "node:fs";
const f = process.argv[2]!, mode = process.argv[3]!; const db = new DatabaseSync(f);
const free = () => (db.prepare("PRAGMA freelist_count").get() as any).freelist_count; const mb = () => (FS.statSync(f).size / 2 ** 20).toFixed(0);
if (mode === "step") { db.exec("PRAGMA synchronous=OFF; PRAGMA auto_vacuum=INCREMENTAL; VACUUM;"); }
db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA journal_size_limit=8388608; PRAGMA cache_size=-16000; PRAGMA temp_store=MEMORY");
db.exec("DELETE FROM item_blobs WHERE item_rowid IN (SELECT rowid FROM items WHERE created_at < 1767139200000); DELETE FROM items WHERE created_at < 1767139200000; PRAGMA wal_checkpoint(TRUNCATE)");
console.log(mode, "auto_vacuum", (db.prepare("PRAGMA auto_vacuum").get() as any).auto_vacuum, "file", mb(), "MiB, free pages", free());
if (mode === "full") { const t = performance.now(); db.exec("VACUUM"); console.log("VACUUM blocks", (performance.now() - t).toFixed(0), "ms, file", mb()); }
else for (const n of [250, 1000]) { const times: number[] = []; for (let i = 0; i < 25 && free() > 0; i++) { const t = performance.now(); db.exec(`PRAGMA incremental_vacuum(${n})`); times.push(performance.now() - t); } times.sort((a, b) => a - b); db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); console.log(`steps of ${n}: median ${times[times.length >> 1]!.toFixed(1)} ms, worst ${times.at(-1)!.toFixed(1)} ms, file`, mb(), "free", free()); }
console.log(mode, db.prepare("PRAGMA quick_check").get());
