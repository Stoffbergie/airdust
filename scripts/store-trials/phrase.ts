import { DatabaseSync } from "node:sqlite"; import * as FS from "node:fs"; const R = process.env.REPO!;
const { foldText, toIndexText } = await import(`${R}/apps/daemon/src/store/searchText.ts`);
const a = new DatabaseSync(process.argv[2]!, { readOnly: true }); const db = new DatabaseSync(":memory:");
const rows = a.prepare("SELECT rowid r, subject s, sender_name n, snippet b FROM items WHERE source='slack' ORDER BY rowid").all() as any[];
db.exec("CREATE TABLE items(rowid INTEGER PRIMARY KEY, b TEXT)"); const ii = db.prepare("INSERT INTO items VALUES(?,?)");
for (const [t, d, p] of [["full", "full", "prefix='3',"], ["col", "column", ""]]) db.exec(`CREATE VIRTUAL TABLE ${t} USING fts5(subject,sender,body,content='',contentless_delete=1,detail=${d},${p} tokenize='unicode61 remove_diacritics 2')`);
db.exec("BEGIN"); const f = db.prepare("INSERT INTO full(rowid,subject,sender,body) VALUES(?,?,?,?)"), c = db.prepare("INSERT INTO col(rowid,subject,sender,body) VALUES(?,?,?,?)");
for (const r of rows) { ii.run(r.r, r.b); const v = [r.r, r.s, r.n, toIndexText(r.b)]; f.run(...v); c.run(...v); } db.exec("COMMIT");
const pick = (k: number) => { const out: string[] = []; for (let i = 0; out.length < 150; i += 97) { const w = foldText(rows[i % rows.length].b).split(" ").filter(Boolean); if (w.length > k + 2) out.push(w.slice(2, 2 + k).join(" ")); } return out; };
const med = (x: number[]) => { x.sort((p, q) => p - q); return `median ${x[x.length >> 1]!.toFixed(2)} 95% ${x[Math.floor(x.length * .95)]!.toFixed(2)} worst ${x.at(-1)!.toFixed(2)} ms`; };
const qf = db.prepare("SELECT f.rowid r FROM full f CROSS JOIN items i ON i.rowid=f.rowid WHERE full MATCH ? ORDER BY f.rowid DESC LIMIT 40"), qc = db.prepare("SELECT c.rowid r, i.b FROM col c CROSS JOIN items i ON i.rowid=c.rowid WHERE col MATCH ? ORDER BY c.rowid DESC");
const run = (name: string, list: string[]) => { const tf: number[] = [], tc: number[] = []; let same = 0, checked = 0; for (const p of list) { let t = performance.now(); const x = qf.all(`body : "${p}"`).map((r: any) => r.r); tf.push(performance.now() - t); t = performance.now(); const y: number[] = []; for (const r of qc.iterate(`body : (${p.split(" ").map((w) => `"${w}"`).join(" AND ")})`) as any) { checked++; if (` ${foldText(r.b)} `.includes(` ${p} `)) { y.push(r.r); if (y.length === 40) break; } } tc.push(performance.now() - t); if (JSON.stringify(x) === JSON.stringify(y)) same++; }
  console.log(`${name}: same answers ${same}/${list.length}; places ${med(tf)}; checked ${med(tc)}; messages read per search ${(checked / list.length).toFixed(0)}`); };
run("2 words", pick(2)); run("3 words", pick(3)); run("common", ["of the", "in the", "to the", "if you", "this is", "can be", "the a", "is the to"]);
