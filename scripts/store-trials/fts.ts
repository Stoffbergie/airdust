import { DatabaseSync } from "node:sqlite";
const a = new DatabaseSync("a.sqlite", { readOnly: true }); const only = process.argv[2];
const chat = (a.prepare("SELECT rowid r, subject s, sender_name n, snippet b FROM items WHERE source='slack' ORDER BY rowid LIMIT 40000").all() as any[]);
const big = chat.map((c) => c.b); const mail: string[] = []; for (let i = 0; i < 6000; i++) { let t = ""; for (let j = i * 7; t.length < 1200; j += 13) t += " " + big[j % big.length]; mail.push(t.slice(0, 2000)); }
const size = (db: DatabaseSync) => { const r = db.prepare("SELECT sum(pgsize) b FROM dbstat WHERE name LIKE 'f%'").get() as any; return r.b / 2 ** 20; };
const words = [...new Set(big.slice(0, 3000).join(" ").toLowerCase().match(/[a-z]{4,}/g)!)].slice(0, 400);
for (const detail of ["full", "column", "none"]) for (const prefix of only === "chat" ? ["prefix='3',", ""] : [""]) for (const batch of only === "chat" ? [100] : [20]) {
  const db = new DatabaseSync(":memory:"); db.exec(`CREATE VIRTUAL TABLE f USING fts5(${only === "chat" ? "subject,sender,body" : "text"}, content='', contentless_delete=1, detail=${detail}, ${prefix} tokenize='${only === "chat" ? "unicode61 remove_diacritics 2" : "ascii"}')`);
  const ins = db.prepare(only === "chat" ? "INSERT INTO f(rowid,subject,sender,body) VALUES(?,?,?,?)" : "INSERT INTO f(rowid,text) VALUES(?,?)");
  let t = performance.now(); const n = only === "chat" ? chat.length : mail.length;
  for (let i = 0; i < n; i++) { if (i % batch === 0) db.exec("BEGIN"); only === "chat" ? ins.run(i + 1, chat[i].s, chat[i].n, chat[i].b) : ins.run(i + 1, mail[i]!); if (i % batch === batch - 1 || i === n - 1) db.exec("COMMIT"); }
  const write = performance.now() - t, before = size(db); t = performance.now(); db.exec("INSERT INTO f(f) VALUES('optimize')"); const opt = performance.now() - t;
  const q = db.prepare("SELECT rowid FROM f WHERE f MATCH ? ORDER BY rowid DESC LIMIT 40"); t = performance.now(); for (const w of words) q.all(`"${w.slice(0, 3)}"*`); const read = (performance.now() - t) / words.length;
  console.log(only, detail.padEnd(6), prefix.padEnd(11), `as written ${before.toFixed(1)} MiB, merged ${size(db).toFixed(1)} MiB, write ${(write / n * 1000).toFixed(0)}us/msg, merge ${opt.toFixed(0)}ms, 3-letter search ${read.toFixed(2)}ms`); db.close();
}
