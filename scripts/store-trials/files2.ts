import * as FS from "node:fs"; import * as P from "node:path"; const R = process.env.REPO!;
const { StoreDb } = await import(`${R}/apps/daemon/src/store/StoreDb.ts`); const K = await import(`${R}/apps/daemon/src/store/keptFiles.ts`); const C = await import(`${R}/apps/daemon/src/server/clearUpAtStart.ts`);
const MB = 2 ** 20; const dir = FS.mkdtempSync("/tmp/keep-"); const store = new StoreDb({ dbPath: P.join(dir, "store.sqlite"), allowSend: false }); const source = { store, dataDir: dir };
const size = () => FS.readdirSync(P.join(dir, "chat-files"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).reduce((s, f) => { try { return s + FS.statSync(P.join(f.parentPath, f.name)).size } catch { return s } }, 0) / MB;
const { createHash } = await import("node:crypto"); const folder = P.join(dir, "chat-files", createHash("sha256").update(K.EVERYBODY).digest("hex")); FS.mkdirSync(folder, { recursive: true });
for (let i = 0; i < 60; i++) { const f = P.join(folder, "old" + i); FS.writeFileSync(f, new Uint8Array(10 * MB)); FS.utimesSync(f, 1e9 + i, 1e9 + i); }
console.log("old folder", size().toFixed(0), "MiB"); C.clearUpAtStart(source); await K.tidyKeptFilesOnce(source);
const names = FS.readdirSync(folder); console.log("after start", size().toFixed(0), "MiB, oldest left", names.map((n) => +n.slice(3)).sort((a, b) => a - b)[0]);
let max = 0; let busy = true; const watch = (async () => { while (busy) { max = Math.max(max, size()); await new Promise((r) => setTimeout(r, 1)); } })();
for (let i = 0; i < 16; i++) { const mb = i % 2 ? 50 : 7; const place = { source, owner: K.EVERYBODY, name: `f${i}` }; await K.keepFile(place, { filename: "f", mimeType: "a/b", bytes: new Uint8Array(mb * MB) }, K.readKeptFileClearCount(place)); max = Math.max(max, size()); }
busy = false; await watch; console.log("saving 50 MiB files back to back: most", max.toFixed(1), "MiB, now", size().toFixed(0)); store.close(); FS.rmSync(dir, { recursive: true });
