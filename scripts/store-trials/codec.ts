import { DatabaseSync } from "node:sqlite"; import * as Z from "node:zlib";
const db = new DatabaseSync("a.sqlite", { readOnly: true });
const dec = (c: number, b: Uint8Array) => c === 1 ? Z.zstdDecompressSync(b) : Buffer.from(b);
const rows = (db.prepare("SELECT rich_codec c, rich_ir_blob b, i.snippet s FROM item_blobs JOIN items i ON i.rowid=item_rowid ORDER BY item_rowid").all() as any[]).map((r) => ({ raw: dec(r.c, r.b), snip: r.s as string, now: r.b.length }));
const sum = (f: (r: typeof rows[0]) => number) => rows.reduce((a, r) => a + f(r), 0); const mb = (n: number) => (n / 2 ** 20).toFixed(1);
console.log("raw", mb(sum((r) => r.raw.length)), "today", mb(sum((r) => r.now)), "snippets", mb(sum((r) => Buffer.byteLength(r.snip))));
const noText = rows.map((r) => { const o = JSON.parse(r.raw.toString()); if (o.text === r.snip) delete o.text; if (!o.links?.length) delete o.links; const b = o.blocks; if (b?.length === 1 && b[0].kind === "text" && b[0].spans.length === 1 && Object.keys(b[0].spans[0]).length === 1 && b[0].spans[0].text === r.snip) delete o.blocks; return Buffer.from(JSON.stringify(o)); });
console.log("blob without repeats of snippet, raw", mb(noText.reduce((a, b) => a + b.length, 0)));
const train = rows.filter((_, i) => i % 40 === 0).map((r) => r.raw), test = rows;
for (const size of [32, 110]) { const dict = Buffer.concat(train).subarray(-size * 1024);
 for (const level of [1, 3, 9, 19]) { const params = { [Z.constants.ZSTD_c_compressionLevel]: level }; const part = test.filter((_, i) => i % 10 === 3); const t = performance.now(); let n = 0, base = 0; const packed = part.map((r) => Z.zstdCompressSync(r.raw, { params, dictionary: dict } as any)); const t1 = performance.now(); for (const p of packed) { n += p.length; Z.zstdDecompressSync(p, { dictionary: dict } as any); } for (const r of part) base += r.now; const t2 = performance.now();
  console.log(`dict ${size}K level ${level}: ${(n / base * 100).toFixed(0)}% of today, write ${((t1 - t) / part.length * 1000).toFixed(0)}us read ${((t2 - t1) / part.length * 1000).toFixed(0)}us`); } }
