import { DatabaseSync } from "node:sqlite"; import * as FS from "node:fs";
const db = new DatabaseSync(process.argv[2]!, { readOnly: true }); const MB = 2 ** 20;
console.log("file MiB", (FS.statSync(process.argv[2]!).size / MB).toFixed(1));
for (const r of db.prepare(`SELECT name, sum(pgsize) b, sum(unused) u FROM dbstat GROUP BY name ORDER BY b DESC LIMIT ${process.argv[3] ?? 34}`).all() as any) console.log(String(r.name).padEnd(38), (r.b / MB).toFixed(2).padStart(8), "unused", (r.u / MB).toFixed(2));
