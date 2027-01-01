import * as FS from "node:fs"; const R = process.env.REPO!;
const { StoreDb } = await import(`${R}/apps/daemon/src/store/StoreDb.ts`); const { ChatTrimmer } = await import(`${R}/apps/daemon/src/adapters/chatTrim.ts`);
const f = process.argv[2]!; const store = new StoreDb({ dbPath: f, allowSend: false }); const g = (q: string) => Object.values(store.db.prepare(q).get())[0];
if (process.argv[3] === "new") { const big = "x".repeat(3000); store.db.exec("CREATE TABLE junk(a)"); store.transaction(() => { const i = store.db.prepare("INSERT INTO junk VALUES(?)"); for (let n = 0; n < 20000; n++) i.run(big); }); store.db.exec("DROP TABLE junk"); }
else store.transaction(() => { store.db.exec("DELETE FROM item_blobs WHERE item_rowid % 3 = 0"); store.db.exec("DROP TABLE person_pictures"); });
store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); const before = FS.statSync(f).size >> 20, free = g("PRAGMA freelist_count"); const t = new ChatTrimmer(); const times: number[] = []; let n = 0;
while (n < 100) { const s = performance.now(); await t.step(store); times.push(performance.now() - s); n++; if (Number(g("PRAGMA freelist_count")) < 64) break; }
store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); times.sort((a, b) => a - b);
console.log(process.argv[3], "auto_vacuum", g("PRAGMA auto_vacuum"), `| ${before} -> ${FS.statSync(f).size >> 20} MiB, free ${free} -> ${g("PRAGMA freelist_count")}, ${n} passes, median ${times[n >> 1]?.toFixed(1)} worst ${times.at(-1)?.toFixed(1)} ms,`, g("PRAGMA quick_check")); store.close();
