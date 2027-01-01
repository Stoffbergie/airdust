import * as FS from "node:fs";
import * as Crypto from "node:crypto";
import * as Child from "node:child_process";
const R = process.env.REPO!;
const { StoreDb } = await import(`${R}/apps/daemon/src/store/StoreDb.ts`);
const { storeChatMessages } = await import(`${R}/apps/daemon/src/adapters/chatMessageStore.ts`);
const { ensureLaterIndexes } = await import(`${R}/apps/daemon/src/store/laterIndexes.ts`);
const out = process.argv[2]!; const scale = Number(process.argv[3] ?? 1);
const MEDIAN = Number(process.env.MEDIAN ?? 90), SPREAD = Number(process.env.SPREAD ?? 1.15);
for (const s of ["", "-wal", "-shm"]) FS.rmSync(out + s, { force: true });
let seed = 42; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const int = (n: number) => Math.floor(rnd() * n);
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const files = Child.execSync(`find ${R}/node_modules/.pnpm -name '*.md' -size +2k | sort | head -4000`, { maxBuffer: 1e9 }).toString().trim().split("\n");
const seen = new Set<string>();
for (const f of files) for (const s of FS.readFileSync(f, "utf8").replace(/```[\s\S]*?```/g, " ").split(/(?<=[.!?])\s+|\n+/)) {
  const t = s.replace(/[*_`#>|[\]]/g, "").trim(); if (t.length > 15 && t.length < 400 && /^[A-Za-z]/.test(t) && t.split(" ").length > 3) seen.add(t);
}
const sentences = [...seen]; console.error("sentences", sentences.length);
let at = 0; const order = sentences.map((_, i) => i).sort(() => rnd() - 0.5);
const say = (len: number) => { let t = ""; while (t.length < len) t += (t ? " " : "") + sentences[order[at++ % order.length]!]; return len < 60 ? t.slice(0, len) : t.slice(0, Math.max(len, 20)); };
const ID = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const code = (p: string, n: number) => p + Array.from({ length: n }, () => ID[int(ID.length)]).join("");
const guid = () => { const h = Crypto.createHash("md5").update(String(rnd())).digest("hex"); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-"); };
const FIRST = "Anna Ben Carla Dirk Emma Finn Greta Hugo Iris Jan Kim Leo Mara Nils Olga Paul Rosa Sven Tara Uwe Vera Wim".split(" ");
const LAST = "Berg Kok Smit Visser Maas Bauer Roth Lang Otto Beck Kraft Vos Meyer Jansen Klein Fischer".split(" ");
const person = (sub: string) => { const n = `${FIRST[int(FIRST.length)]} ${LAST[int(LAST.length)]}`; return { sub, name: n, initials: n.split(" ").map((w) => w[0]).join(""), tint: "abcdefgh"[int(8)] }; };
const END = Date.UTC(2026, 11, 31), YEAR = 365 * 864e5;
const store = new StoreDb({ dbPath: out, allowSend: false });
store.db.exec("PRAGMA synchronous=OFF");
const acct = (id: string, source: string) => store.upsertAccount({ id, source, displayName: id, label: id.slice(0, 12), address: "me@tidewell.co", isPersonal: false, freshness: "live", enabled: true });
function chats(source: "slack" | "teams" | "whatsapp", accountId: string, total: number, nChats: number, years: number) {
  acct(accountId, source);
  const people = Array.from({ length: 220 }, () => person(source === "slack" ? code("U", 10) : source === "teams" ? `8:orgid:${guid()}` : `${31600000000 + int(99999999)}@s.whatsapp.net`));
  const insC = store.db.prepare(`INSERT INTO containers(id,account_id,source,kind,external_id,workspace_name,name,topic,member_count) VALUES (?,?,?,?,?,?,?,?,?)`);
  const weights = Array.from({ length: nChats }, (_, i) => 1 / (i + 1) ** 0.9); const sum = weights.reduce((a, b) => a + b);
  for (let c = 0; c < nChats; c++) {
    const ext = source === "slack" ? code("C", 10) : source === "teams" ? `19:${guid()}_${guid()}@unq.gbl.spaces` : `${31600000000 + int(99999999)}@s.whatsapp.net`;
    const name = `${["project", "team", "help", "alerts", "design"][c % 5]}-${FIRST[int(FIRST.length)]!.toLowerCase()}-${c}`;
    const id = `${accountId}:${ext}`; insC.run(id, accountId, source, c % 3 ? "dm" : "channel", ext, "Tidewell", name, "", 8);
    const n = Math.max(1, Math.round((total * weights[c]!) / sum)); const members = people.slice(0, 5 + int(60));
    const target = { source, accountId, containerId: id, containerExternalId: ext, containerName: name, isSelf: (s: string) => s === members[0]!.sub };
    let parent: string | undefined, left = 0; const batch: unknown[] = [];
    for (let m = 0; m < n; m++) {
      const ms = Math.floor(END - years * YEAR * (1 - Math.sqrt((m + 1) / (n + 1)))) + int(900);
      const externalId = source === "slack" ? `${Math.floor(ms / 1000)}.${String(int(1e6)).padStart(6, "0")}` : source === "teams" ? String(ms) : code("3EB0", 16);
      const isReply = source === "slack" && left > 0; if (isReply) left--; 
      const p = members[int(members.length)]!; const text = say(Math.min(8000, Math.max(3, Math.round(MEDIAN * Math.exp(SPREAD * gauss())))));
      const spans: unknown[] = rnd() < 0.25 ? [{ text: text.slice(0, text.length >> 1) }, { text: p.name, isMention: true }, { text: text.slice(text.length >> 1) }] : [{ text }];
      if (rnd() < 0.15) spans.push({ text: `https://tidewell.atlassian.net/browse/TW-${int(9999)}`, href: `https://tidewell.atlassian.net/browse/TW-${int(9999)}` });
      batch.push({ externalId, parentExternalId: isReply ? parent : undefined, senderSubjectId: p.sub, senderName: p.name, senderInitials: p.initials, senderTint: p.tint, createdAtMs: ms, bodyText: text,
        blocks: [{ kind: "text", spans }], isMention: rnd() < 0.03, replyCount: 0, links: [],
        reactions: rnd() < 0.12 ? [{ emoji: "👍", count: 1 + int(4), meReacted: false, people: [p.sub.toLowerCase()] }] : [],
        files: rnd() < 0.05 ? [{ externalId: code("F", 10), name: `plan-${int(999)}.pdf`, mimeType: "application/pdf", sizeBytes: int(1e6), place: { url: `https://files.slack.com/files-pri/T0-${code("F", 10)}/plan.pdf` } }] : [] });
      if (source === "slack" && !isReply && rnd() < 0.18) { parent = externalId; left = 1 + int(6); }
      if (batch.length === 100 || m === n - 1) store.transaction(() => storeChatMessages(store, target, batch.splice(0)));
    }
  }
}
const k = (n: number) => Math.round(n * scale);
chats("slack", `slack:${code("T", 10)}:${code("U", 10)}`, k(46000), 220, 7);
chats("slack", `slack:${code("T", 10)}:${code("U", 10)}`, k(40600), 180, 5);
chats("teams", `teams:${guid()}:${guid()}`, k(8300), 90, 2);
chats("whatsapp", "whatsapp:31612345678@s.whatsapp.net", k(3900), 60, 4);
acct("mail:one", "mail");
for (let i = 0; i < k(3740); i++) { const p = person(""); const ms = END - Math.floor(rnd() * YEAR); const body = say(1200);
  store.upsertItem({ id: `mail:mail:one:${100000 + i}`, accountId: "mail:one", source: "mail", kind: "mail", threadId: `thread:mail:one:${100000 + i}`, containerId: "mail:one:INBOX", externalId: String(100000 + i), globalKey: `<${guid()}@mail.tidewell.co>`, senderSubjectId: `${p.name.replace(" ", ".")}@tidewell.co`, senderName: p.name, senderEmail: `${p.name.replace(" ", ".")}@tidewell.co`, senderInitials: p.initials, senderTint: p.tint, createdAt: ms, subject: say(45), snippet: body.slice(0, 180), bodyText: body, bodyState: 2, bodyRef: `/Users/me/Library/Mail/V11/${guid()}/INBOX.mbox/Data/1/0/1/Messages/${100000 + i}.emlx`, containerIds: ["mail:one:INBOX"] }); }
const insE = store.db.prepare(`INSERT INTO calendar_events(id,account_id,source,calendar_id,calendar_label,provider_event_id,occurrence_key,ical_uid,title,description,start_at,end_at,day_of_month,start_hour,duration_minutes,organizer_name,organizer_email,attendees_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,9,60,?,?,?)`);
store.transaction(() => { let uid = "", desc = "", title = "", att = ""; for (let i = 0; i < k(7000); i++) { if (i % 12 === 0) { uid = `${guid()}@google.com`; desc = say(700); title = say(35); att = JSON.stringify(Array.from({ length: 1 + int(9) }, () => { const p = person(""); return { name: p.name, email: `${p.name.replace(" ", ".")}@tidewell.co`, role: "required", responseStatus: "accepted" }; })); }
  const s = END + (i - 3500) * 36e5; const cal = "cal:F1F2A3B4-1111"; insE.run(`event:${cal}:${uid}:${s}`, "calendar:one", "calendar", cal, "Work", uid, String(s), uid, title, desc, s, s + 36e5, "Anna Berg", "anna@tidewell.co", att); } });
const insP = store.db.prepare(`INSERT INTO person_pictures VALUES (?,?,?,?,?,?)`); const a0 = store.db.prepare(`SELECT id FROM accounts WHERE source='slack' LIMIT 1`).get().id;
store.transaction(() => { for (let i = 0; i < k(2400); i++) insP.run(a0, `u${i}`, guid(), "image/png", Crypto.randomBytes(3000 + int(5500)), END); });
store.close(); await ensureLaterIndexes(out);
