import * as NodeWorkerThreads from "node:worker_threads";

import type { GlobalSearchResponse } from "@airdust/contracts";

import { runScopedSearch } from "./SearchEngine.ts";
import type { StoreDb } from "./StoreDb.ts";

const WORKER_BOOTSTRAP = `
const { parentPort, workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const genArr = new Int32Array(workerData.genSab);
const db = new DatabaseSync(workerData.dbPath, { readOnly: true, timeout: 100 });
db.exec("PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000; PRAGMA mmap_size = 0;");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtTime(ts, nowMs) {
  const d = new Date(ts);
  const now = new Date(nowMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return hh + ":" + mm;
  }
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) {
    return "Yesterday " + hh + ":" + mm;
  }
  const label = String(d.getDate()) + " " + (MONTHS[d.getMonth()] || "");
  return d.getFullYear() === now.getFullYear() ? label : label + " " + String(d.getFullYear());
}

function fmtBytes(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : String(Math.max(1, Math.round(bytes / 1024))) + " KB";
}

function scoreHit(rankIdx, bm25, createdAt, nowMs, qLower, title, sender) {
  const ageDays = Math.max(0, (nowMs - createdAt) / 86400000);
  const recency = 0.06 / (1 + ageDays / 5);
  const base = 0.1 + 1 / (60 + rankIdx) + (bm25 !== undefined ? Math.min(0.04, Math.abs(bm25) * 0.005) : 0);
  const tBonus = title.toLowerCase().includes(qLower) ? 0.05 : 0;
  const sBonus = sender.toLowerCase().includes(qLower) ? 0.03 : 0;
  return base + recency + tBonus + sBonus;
}

function scoreFuzzy(qLower, haystack, createdAt, nowMs, requireStrong) {
  const text = haystack.toLowerCase();
  const ageDays = Math.max(0, (nowMs - createdAt) / 86400000);
  const recency = 0.008 / (1 + ageDays / 10);
  if (!qLower.length) return null;
  if (text.includes(qLower)) return 0.045 + recency;
  let qi = 0;
  for (let i = 0; i < text.length && qi < qLower.length; i++) {
    if (text[i] === qLower[qi]) qi++;
  }
  if (requireStrong && qi < qLower.length) return null;
  const uniqChars = new Set(qLower);
  let shared = 0;
  for (const ch of uniqChars) { if (text.includes(ch)) shared++; }
  return (qi / qLower.length) * 0.02 + (shared / Math.max(1, uniqChars.size)) * 0.01 + recency;
}

parentPort.on("message", (msg) => {
  if (msg === "close") { db.close(); process.exit(0); }
  if (msg.slot >= 0 && msg.seq < Atomics.load(genArr, msg.slot)) {
    parentPort.postMessage({ id: msg.id, skipped: true });
    return;
  }
  const t0 = performance.now();
  const nowMs = Date.now();
  const trimmed = String(msg.query || "").trim();
  const qLower = trimmed.toLowerCase();
  const tokens = trimmed.split(/\\s+/).map((t) => t.replace(/["'*():^]/g, "")).filter(Boolean);
  const ftsExpr = tokens.length ? tokens.map((t) => t.length >= 3 ? '"' + t + '"*' : '"' + t + '"').join(" AND ") : null;
  const cols = "i.rowid, i.id, i.account_id, i.source, i.kind, i.container_id, (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id, i.sender_name, i.sender_email, i.sender_initials, i.sender_tint, i.sender_avatar_url, i.subject, i.snippet, i.created_at";
  const hits = [];
  const mapRow = (r, idx, overrideScore) => {
    const isChat = r.source === "teams" || r.source === "slack";
    const title = r.subject || r.snippet.slice(0, 60);
    return {
      id: r.id,
      kind: r.source === "notes" ? "note" : r.source === "reminders" ? "reminder" : isChat ? "channel" : "mail",
      source: r.source, accountId: r.account_id, title,
      subtitle: r.sender_name + " · " + r.source, snippet: r.snippet,
      time: fmtTime(r.created_at, nowMs), initials: r.sender_initials, tint: r.sender_tint,
      avatarUrl: r.sender_avatar_url || undefined,
      senderEmail: r.sender_email || undefined,
      channelId: r.container_id || undefined,
      targetSection: isChat ? "chats" : "inbox",
      targetId: isChat ? (r.container_id || r.id) : (r.inbox_id || r.id),
      score: overrideScore !== undefined ? overrideScore : scoreHit(idx, r.score, r.created_at, nowMs, qLower, title, r.sender_name)
    };
  };
  if (ftsExpr) {
    for (const acc of msg.allowedAccounts) {
      if (msg.slot >= 0 && msg.seq < Atomics.load(genArr, msg.slot)) {
        parentPort.postMessage({ id: msg.id, skipped: true });
        return;
      }
      const bodyTable = "fts_body_" + acc.seq;
      const headTable = "fts_head_" + acc.seq;
      const probe = db.prepare("SELECT rowid FROM " + bodyTable + " WHERE " + bodyTable + " MATCH ? LIMIT 501").all(ftsExpr);
      let rows;
      if (probe.length <= 500) {
        rows = db.prepare("SELECT " + cols + ", bm25(" + bodyTable + ") AS score FROM " + bodyTable + " JOIN items i ON i.rowid = " + bodyTable + ".rowid WHERE " + bodyTable + " MATCH ? AND i.account_id = ? ORDER BY score LIMIT 20").all(ftsExpr, acc.id);
      } else {
        const mergedMap = new Map();
        const headRows = db.prepare("SELECT " + cols + " FROM " + headTable + " JOIN items i ON i.rowid = " + headTable + ".rowid WHERE " + headTable + " MATCH ? AND i.account_id = ? ORDER BY " + headTable + ".rowid DESC LIMIT 20").all(ftsExpr, acc.id);
        const bodyRows = db.prepare("SELECT " + cols + " FROM " + bodyTable + " JOIN items i ON i.rowid = " + bodyTable + ".rowid WHERE " + bodyTable + " MATCH ? AND i.account_id = ? ORDER BY " + bodyTable + ".rowid DESC LIMIT 40").all(ftsExpr, acc.id);
        for (const r of [...headRows, ...bodyRows]) { if (!mergedMap.has(r.rowid)) mergedMap.set(r.rowid, r); }
        rows = [...mergedMap.values()].sort((a, b) => b.created_at - a.created_at).slice(0, 40);
      }
      for (let i = 0; i < rows.length; i++) hits.push(mapRow(rows[i], i));
    }
  }
  const accIds = msg.allowedAccounts.map((a) => a.id);
  const like = "%" + qLower + "%";
  const ph = accIds.map(() => "?").join(", ");
  const calRows = accIds.length
    ? db.prepare("SELECT id, account_id, title, description, organizer_name, day_of_month, start_hour, duration_minutes FROM calendar_events WHERE account_id IN (" + ph + ") AND (lower(title) LIKE ? OR lower(description) LIKE ? OR lower(organizer_name) LIKE ?) ORDER BY start_at ASC LIMIT 6").all(...accIds, like, like, like)
    : [];
  for (let i = 0; i < calRows.length; i++) {
    const c = calRows[i];
    hits.push({
      id: c.id, kind: "calendar", source: "calendar", accountId: c.account_id,
      title: c.title, subtitle: c.organizer_name + " · " + c.duration_minutes + " min",
      snippet: c.description, time: "Day " + c.day_of_month + " · " + String(Math.floor(c.start_hour)).padStart(2, "0") + ":" + String(Math.round((c.start_hour % 1) * 60)).padStart(2, "0"),
      calendarDayNum: c.day_of_month, targetSection: "calendar", targetId: c.id, score: 0.11 - i * 0.002
    });
  }
  if (hits.length < 4 && accIds.length) {
    const requireStrong = hits.length > 0;
    const existing = new Set(hits.map((h) => h.id));
    const recent = db.prepare("SELECT " + cols + " FROM items i WHERE i.account_id IN (" + ph + ") ORDER BY i.created_at DESC LIMIT 120").all(...accIds);
    const fuzzy = [];
    for (let i = 0; i < recent.length; i++) {
      const r = recent[i];
      if (existing.has(r.id)) continue;
      const sc = scoreFuzzy(qLower, (r.subject || "") + " " + (r.sender_name || "") + " " + (r.sender_email || "") + " " + (r.snippet || ""), r.created_at, nowMs, requireStrong);
      if (sc !== null) fuzzy.push(mapRow(r, i, sc));
    }
    fuzzy.sort((a, b) => b.score - a.score);
    hits.push(...fuzzy.slice(0, 6));
  }
  hits.sort((a, b) => b.score - a.score);
  const uniq = [];
  const seen = new Set();
  for (const h of hits) { if (!seen.has(h.id)) { seen.add(h.id); uniq.push(h); } if (uniq.length >= 12) break; }
  const channels = accIds.length
    ? db.prepare("SELECT id, name, topic, workspace_name AS workspaceName FROM containers WHERE account_id IN (" + ph + ") AND kind = 'channel' AND is_included = 1 AND (lower(name) LIKE ? OR lower(topic) LIKE ?) LIMIT 6").all(...accIds, like, like)
    : [];
  const attRows = accIds.length
    ? db.prepare("SELECT a.id, a.filename, a.mime_type, a.size_bytes, a.source, a.item_id, a.container_id, (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = a.thread_id LIMIT 1) AS inbox_id FROM attachments a WHERE a.account_id IN (" + ph + ") AND lower(a.filename) LIKE ? ORDER BY a.created_at DESC LIMIT 6").all(...accIds, like)
    : [];
  if (trimmed.length >= 3 && attRows.length === 0) {
    const triExpr = '"' + trimmed.replace(/"/g, "") + '"';
    for (const acc of msg.allowedAccounts) {
      try {
        const tri = db.prepare("SELECT label, sub, target_section, target_id FROM fts_ent_" + acc.seq + " WHERE fts_ent_" + acc.seq + " MATCH ? AND kind = 'attachment' LIMIT 4").all(triExpr);
        for (const t of tri) {
          attRows.push({ id: "tri-" + t.target_id + "-" + t.label, filename: t.label, mime_type: t.sub || "application/octet-stream", size_bytes: 1024, source: t.target_section === "chats" ? "teams" : "mail", item_id: t.target_id, container_id: t.target_section === "chats" ? t.target_id : null, inbox_id: t.target_section === "inbox" ? t.target_id : null });
        }
      } catch {}
    }
  }
  const attachments = attRows.slice(0, 6).map((a) => ({
    id: a.id, name: a.filename, sizeLabel: fmtBytes(a.size_bytes), mimeType: a.mime_type,
    targetSection: a.source === "teams" || a.source === "slack" ? "chats" : "inbox",
    targetId: a.source === "teams" || a.source === "slack" ? (a.container_id || a.item_id) : (a.inbox_id || a.item_id)
  }));
  if (msg.slot >= 0 && msg.seq < Atomics.load(genArr, msg.slot)) {
    parentPort.postMessage({ id: msg.id, skipped: true });
    return;
  }
  parentPort.postMessage({
    id: msg.id, skipped: false,
    response: {
      query: msg.query, durationMs: Number((performance.now() - t0).toFixed(2)),
      sourceCount: msg.allowedAccounts.length, bestMatch: uniq[0],
      related: uniq.slice(1), channels, attachments
    }
  });
});
`;

interface PendingSearch {
  readonly resolve: (res: GlobalSearchResponse) => void;
  readonly reject: (err: Error) => void;
  readonly query: string;
  readonly sourceCount: number;
}

/** Dedicated read-only Search Worker lane with per-client cancellation and error recovery. */
export class SearchLane {
  private readonly store: StoreDb;
  private readonly genArr: Int32Array;
  private readonly clientSlots = new Map<string, number>();
  private readonly pending = new Map<number, PendingSearch>();
  private nextReqId = 1;
  private worker: NodeWorkerThreads.Worker | undefined;

  constructor(store: StoreDb) {
    this.store = store;
    const sab = new SharedArrayBuffer(4 * 32);
    this.genArr = new Int32Array(sab);
    if (store.dbPath !== ":memory:") {
      this.spawnWorker(sab);
    }
  }

  private spawnWorker(sab: SharedArrayBuffer): void {
    const w = new NodeWorkerThreads.Worker(WORKER_BOOTSTRAP, {
      eval: true,
      workerData: { dbPath: this.store.dbPath, genSab: sab },
    });
    w.on(
      "message",
      (msg: {
        readonly id: number;
        readonly skipped: boolean;
        readonly response?: GlobalSearchResponse;
      }) => {
        const entry = this.pending.get(msg.id);
        if (entry === undefined) return;
        this.pending.delete(msg.id);
        if (msg.skipped || msg.response === undefined) {
          entry.resolve({
            query: entry.query,
            durationMs: 0,
            sourceCount: entry.sourceCount,
            related: [],
            channels: [],
            attachments: [],
          });
          return;
        }
        entry.resolve(msg.response);
      },
    );
    const failAll = (reason: string) => {
      this.worker = undefined;
      for (const entry of this.pending.values()) {
        entry.reject(new Error(reason));
      }
      this.pending.clear();
    };
    w.on("error", (err) =>
      failAll(`Search worker error: ${err instanceof Error ? err.message : String(err)}`),
    );
    w.on("exit", (code) => {
      if (code !== 0) failAll(`Search worker exited unexpectedly (${String(code)})`);
    });
    this.worker = w;
  }

  private resolveClientSlot(clientKey: string): number {
    const existing = this.clientSlots.get(clientKey);
    if (existing !== undefined) return existing;
    const next = this.clientSlots.size % 32;
    this.clientSlots.set(clientKey, next);
    return next;
  }

  /** Runs an off-main-thread search with per-client `Atomics` latest-wins cancellation. */
  async searchAsync(
    query: string,
    allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>,
    clientKey = "ui-palette",
  ): Promise<GlobalSearchResponse> {
    if (this.worker === undefined || query.trim().length === 0) {
      return runScopedSearch(this.store.db, { query, allowedAccounts });
    }
    const slot = this.resolveClientSlot(clientKey);
    const seq = Atomics.add(this.genArr, slot, 1) + 1;
    const id = this.nextReqId;
    this.nextReqId += 1;
    const worker = this.worker;
    return new Promise<GlobalSearchResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, query, sourceCount: allowedAccounts.length });
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage({ id, slot, seq, query, allowedAccounts });
    });
  }

  close(): void {
    const worker = this.worker;
    this.worker = undefined;
    for (const entry of this.pending.values()) {
      entry.reject(new Error("SearchLane closed"));
    }
    this.pending.clear();
    if (worker !== undefined) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage("close");
      void worker.terminate();
    }
  }
}
