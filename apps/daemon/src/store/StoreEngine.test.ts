// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as NodeZlib from "node:zlib";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { queryCalendarEvents } from "../modules/calendar/store/CalendarQueries.ts";
import { parseEmlxBuffer } from "../modules/mail/reading/emlxParser.ts";
import { resolveEmlxPath } from "../modules/mail/sync/envelopeReader.ts";
import { syncMailFromDisk } from "../modules/mail/sync/syncMailFromDisk.ts";
import { decodeNoteContent } from "../modules/notes/noteContent.ts";
import { runScopedSearch } from "../modules/search/SearchEngine.ts";
import { DaemonServer } from "../server/DaemonServer.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { StoreDb } from "./StoreDb.ts";

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sendUnixRequest(options: {
  readonly socketPath: string;
  readonly path: string;
  readonly method: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      {
        socketPath: options.socketPath,
        path: options.path,
        method: options.method,
        headers: options.headers,
      },
      (res) => {
        const chunks: Array<Buffer> = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function createSampleEnvelopeDb(mailRoot: string): DatabaseSync {
  const dataDir = NodePath.join(mailRoot, "V10", "MailData");
  NodeFS.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(NodePath.join(dataDir, "Envelope Index"));
  db.exec(`
    CREATE TABLE messages (ROWID INTEGER PRIMARY KEY, global_message_id INTEGER, conversation_id INTEGER, sender INTEGER,
      subject INTEGER, summary INTEGER, date_received INTEGER, mailbox INTEGER, read INTEGER, deleted INTEGER, flagged INTEGER);
    CREATE TABLE mailboxes (ROWID INTEGER PRIMARY KEY, url TEXT);
    CREATE TABLE labels (message_id INTEGER, mailbox_id INTEGER);
    CREATE TABLE addresses (ROWID INTEGER PRIMARY KEY, address TEXT, comment TEXT);
    CREATE TABLE subjects (ROWID INTEGER PRIMARY KEY, subject TEXT);
    CREATE TABLE summaries (ROWID INTEGER PRIMARY KEY, summary TEXT);
    CREATE TABLE message_global_data (ROWID INTEGER PRIMARY KEY, message_id_header TEXT);
    CREATE TABLE properties (key TEXT, value TEXT);
    INSERT INTO mailboxes VALUES (10, 'imap://me%40mail.example/INBOX'), (20, 'imap://me%40mail.example/%5BGmail%5D/All%20Mail');
    INSERT INTO addresses VALUES (1, 'annelie@tidewell.co', 'Annelie');
    INSERT INTO subjects VALUES (1, 'Board deck');
    INSERT INTO messages VALUES (1, 1, 1, 1, 1, NULL, 1700000000, 20, 1, 0, 0), (2, 2, 2, 1, 1, NULL, 1700000060, 20, 0, 0, 1);
    INSERT INTO labels VALUES (1, 10), (2, 10);
  `);
  return db;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("StoreDb durability, FTS5 isolation, backfill recency, and calendar range", () => {
  it("enforces synchronous=FULL and recovers dispatching outbox intents to uncertain across reopen", () => {
    const dir = makeTempDir("airdust-wal-");
    const dbPath = NodePath.join(dir, "store.sqlite");
    const s1 = new StoreDb({ dbPath, allowSend: false });
    const syncMode = sqlGet<{ readonly synchronous: number }>(s1.db, `PRAGMA synchronous`);
    expect(syncMode?.synchronous).toBe(2);

    const staged = s1.stageOutboxAction({
      opId: "op-crash-1",
      accountId: "mail:dirk@tidewell.co",
      accountAddress: "dirk@tidewell.co",
      kind: "mail_reply",
      summary: "Test reply",
      payload: { body: "hello" },
    });
    expect(staged.state).toBe("staged_no_send");
    s1.db.prepare(`UPDATE outbox SET state = 'dispatching' WHERE id = ?`).run(staged.id);
    s1.close();

    const s2 = new StoreDb({ dbPath, allowSend: false });
    const recovered = sqlGet<{ readonly state: string }>(
      s2.db,
      `SELECT state FROM outbox WHERE id = ?`,
      staged.id,
    );
    expect(recovered?.state).toBe("uncertain");
    s2.close();
  });

  it("isolates per-account FTS5 partitions with non-zero BM25 and exact 20/20 backfill recency", () => {
    const dir = makeTempDir("airdust-fts-");
    const store = new StoreDb({ dbPath: NodePath.join(dir, "store.sqlite"), allowSend: false });
    store.upsertAccount({
      id: "mail:work",
      source: "mail",
      displayName: "Work",
      label: "Work",
      address: "work@tidewell.co",
      isPersonal: false,
      freshness: "live",
      enabled: true,
    });
    store.upsertAccount({
      id: "mail:personal",
      source: "mail",
      displayName: "Personal",
      label: "Personal",
      address: "me@personal.dev",
      isPersonal: true,
      freshness: "live",
      enabled: true,
    });
    const baseNow = Date.UTC(2026, 11, 8, 12, 0);
    for (let i = 0; i < 20; i += 1) {
      store.upsertItem({
        id: `recent-${String(i)}`,
        accountId: "mail:work",
        source: "mail",
        kind: "mail",
        threadId: `th-r-${String(i)}`,
        externalId: `r-${String(i)}`,
        globalKey: `r-${String(i)}`,
        senderSubjectId: "a@b.co",
        senderName: "Annelie",
        senderEmail: "a@b.co",
        senderInitials: "AK",
        senderTint: "a",
        createdAt: baseNow - i * 1000,
        subject: `Recent budget review ${String(i)}`,
        snippet: "Q4 budget planning",
        bodyText: "Q4 budget planning and exact phrase match",
        bodyState: 1,
      });
    }
    for (let i = 0; i < 500; i += 1) {
      store.upsertItem({
        id: `hist-${String(i)}`,
        accountId: "mail:work",
        source: "mail",
        kind: "mail",
        threadId: `th-h-${String(i)}`,
        externalId: `h-${String(i)}`,
        globalKey: `h-${String(i)}`,
        senderSubjectId: "old@b.co",
        senderName: "Archive",
        senderEmail: "old@b.co",
        senderInitials: "AR",
        senderTint: "b",
        createdAt: baseNow - 86_400_000 * (10 + i),
        subject: `Historical budget memo ${String(i)}`,
        snippet: "Old budget archive",
        bodyText: "Old budget archive",
        bodyState: 1,
      });
    }
    store.upsertItem({
      id: "personal-secret",
      accountId: "mail:personal",
      source: "mail",
      kind: "mail",
      threadId: "th-p",
      externalId: "p-1",
      globalKey: "p-1",
      senderSubjectId: "doc@clinic.test",
      senderName: "Clinic",
      senderEmail: "doc@clinic.test",
      senderInitials: "CL",
      senderTint: "c",
      createdAt: baseNow + 1000,
      subject: "Personal budget tax receipt",
      snippet: "Personal budget tax receipt",
      bodyText: "Personal budget tax receipt",
      bodyState: 1,
    });

    const workSeq = store.getAccountSeq("mail:work") ?? 1;
    const workOnly = runScopedSearch(store.db, {
      query: "budget",
      allowedAccounts: [{ id: "mail:work", seq: workSeq }],
      limit: 20,
    });
    const returnedIds = [
      ...(workOnly.bestMatch !== undefined ? [workOnly.bestMatch.id] : []),
      ...workOnly.related.map((h) => h.id),
    ];
    expect(returnedIds).not.toContain("personal-secret");
    expect(returnedIds.filter((id) => id.startsWith("recent-")).length).toBe(20);
    expect(workOnly.bestMatch?.score).not.toBe(0);
    store.close();
  });

  it("queries Two-Tier Calendar B-Tree accurately across 1900, 1951, 2026, 2089, and 2100", () => {
    const dir = makeTempDir("airdust-cal-");
    const store = new StoreDb({ dbPath: NodePath.join(dir, "store.sqlite"), allowSend: false });
    const years = [1900, 1951, 2026, 2089, 2100];
    const ins = store.db.prepare(
      `INSERT INTO calendar_events(
         id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
         title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long, rsvp_status, rsvp_capability
       ) VALUES (?, 'calendar:work', 'calendar', 'work', 'Work', ?, ?, ?, ?, '', ?, ?, 15, 10, 60, 0, 0, 'accepted', 'calendar_handoff')`,
    );
    for (const yr of years) {
      const start = Date.UTC(yr, 5, 15, 10, 0);
      ins.run(
        `ev-${String(yr)}`,
        `p-${String(yr)}`,
        `orig:${String(start)}`,
        `uid-${String(yr)}`,
        `Event ${String(yr)}`,
        start,
        start + 3_600_000,
      );
    }
    for (const yr of years) {
      const start = Date.UTC(yr, 5, 15, 0, 0);
      const found = queryCalendarEvents(store.db, {
        rangeStartMs: start,
        rangeEndMs: start + 86_400_000,
        nowMs: start,
      });
      expect(found.map((e) => e.id)).toEqual([`ev-${String(yr)}`]);
    }
    store.close();
  });
});

describe("Local file parsers and mail sync", () => {
  it("follows flag swaps and label-only changes in Apple Mail", () => {
    const dir = makeTempDir("airdust-mail-diff-");
    const mailRoot = NodePath.join(dir, "Mail");
    const index = createSampleEnvelopeDb(mailRoot);
    const store = new StoreDb({ dbPath: NodePath.join(dir, "store.sqlite"), allowSend: false });
    const sync = () => syncMailFromDisk(store, { mailRoot, nowMs: Date.now(), force: true });
    const inbox = () =>
      sqlAll<{ readonly target_id: string; readonly unread: number; readonly flagged: number }>(
        store.db,
        `SELECT target_id, unread, flagged FROM inbox_items ORDER BY target_id`,
      ).map((row) => [row.target_id, row.unread, row.flagged]);

    expect(sync()).toBeGreaterThan(0);
    expect(inbox()).toEqual([
      ["mail-row-1", 0, 0],
      ["mail-row-2", 1, 1],
    ]);
    expect(sync()).toBe(0);

    index.exec(`UPDATE messages SET read = 1 - read, flagged = 1 - flagged`);
    sync();
    expect(inbox()).toEqual([
      ["mail-row-1", 1, 1],
      ["mail-row-2", 0, 0],
    ]);

    index.exec(`DELETE FROM labels WHERE message_id = 1`);
    sync();
    expect(inbox()).toEqual([["mail-row-2", 0, 0]]);
    index.close();
    store.close();
  });

  it("parses .emlx attachments, resolves .partial.emlx, and decodes gzip+protobuf Apple Notes", () => {
    const dir = makeTempDir("airdust-parse-");
    const rawRfc = [
      "Message-ID: <m1@test>",
      "Subject: Board Deck",
      "From: Annelie <annelie@tidewell.co>",
      'Content-Type: multipart/mixed; boundary="B1"',
      "",
      "--B1",
      "Content-Type: text/plain",
      "",
      "Hello board team.",
      "--B1",
      'Content-Type: application/pdf; name="deck.pdf"',
      'Content-Disposition: attachment; filename="deck.pdf"',
      "",
      "%PDF-1.7",
      "--B1--",
    ].join("\r\n");
    const emlx = Buffer.from(`${String(Buffer.byteLength(rawRfc))}\n${rawRfc}\n`);
    const parsed = parseEmlxBuffer(emlx);
    expect(parsed.subject).toBe("Board Deck");
    expect(parsed.textBody).toContain("Hello board team.");
    expect(parsed.attachments[0]?.filename).toBe("deck.pdf");

    const msgDir = NodePath.join(dir, "INBOX.mbox", "STORE", "Data", "Messages");
    NodeFS.mkdirSync(msgDir, { recursive: true });
    const partialPath = NodePath.join(msgDir, "77.partial.emlx");
    NodeFS.writeFileSync(partialPath, emlx);
    expect(
      resolveEmlxPath({
        versionRoot: dir,
        mailboxRelPath: "INBOX.mbox",
        storeUuid: "STORE",
        rowId: 77,
      }),
    ).toBe(partialPath);

    const textBytes = Buffer.from("Board Notes\nConfirm §4.2\nSend deck", "utf8");
    const titleRun = Buffer.from([0x2a, 0x02, 0x08, 0x0c]);
    const todoUndone = Buffer.from([0x2a, 0x06, 0x08, 0x0d, 0x12, 0x02, 0x2a, 0x00]);
    const todoDone = Buffer.from([0x2a, 0x08, 0x08, 0x09, 0x12, 0x04, 0x2a, 0x02, 0x10, 0x01]);
    const noteBody = Buffer.concat([
      Buffer.from([0x12, textBytes.length]),
      textBytes,
      titleRun,
      todoUndone,
      todoDone,
    ]);
    const innerDoc = Buffer.concat([Buffer.from([0x1a, noteBody.length]), noteBody]);
    const outerProto = Buffer.concat([Buffer.from([0x12, innerDoc.length]), innerDoc]);
    const gz = NodeZlib.gzipSync(outerProto);
    const decoded = decodeNoteContent(gz);
    expect(decoded.text).toContain("Board Notes");
    expect(decoded.checklistDone).toBe(1);
    expect(decoded.checklistTotal).toBe(2);
  });
});

describe("DaemonServer loopback RPC and fail-closed Unix socket boundary", () => {
  it("enforces Origin 403, MAC verification, scope isolation, and no-send staging", async () => {
    const dir = makeTempDir("airdust-srv-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "local-fixtures",
      allowSend: false,
      port: 0,
      socketPath: NodePath.join(dir, "d.sock"),
    });
    const addr = await server.start();

    try {
      const healthRes = await fetch(`http://127.0.0.1:${String(addr.port)}/api/health`);
      const health = (await healthRes.json()) as {
        readonly ok: boolean;
        readonly allowSend: boolean;
      };
      expect(health.ok).toBe(true);
      expect(health.allowSend).toBe(false);

      const stageRes = await fetch(`http://127.0.0.1:${String(addr.port)}/api/rpc`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-airdust-ui-token": addr.uiToken,
        },
        body: JSON.stringify({
          method: "mail.stageReply",
          params: { inboxId: "mail-501", body: "Looks great — staged locally only." },
        }),
      });
      expect(stageRes.status).toBe(200);
      const outboxRow = sqlGet<{ readonly state: string }>(
        server.runtime.store.db,
        `SELECT state FROM outbox WHERE kind = 'mail_reply' ORDER BY created_at DESC LIMIT 1`,
      );
      expect(outboxRow?.state).toBe("staged_no_send");

      const badOrigin = await sendUnixRequest({
        socketPath: addr.socketPath,
        path: "/local/call",
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer tok-inbox-demo",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ method: "whoami" }),
      });
      expect(badOrigin.status).toBe(403);

      const scopedSearch = await sendUnixRequest({
        socketPath: addr.socketPath,
        path: "/local/call",
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer tok-inbox-demo",
        },
        body: JSON.stringify({
          method: "search",
          params: { query: "Renewal" },
        }),
      });
      expect(scopedSearch.status).toBe(200);
      expect(scopedSearch.body).not.toContain("dirk@home.example");

      server.runtime.store.db
        .prepare(`UPDATE connections SET mac = 'tampered-mac' WHERE id = 'inbox-assistant'`)
        .run();
      const tamperedRes = await sendUnixRequest({
        socketPath: addr.socketPath,
        path: "/local/call",
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer tok-inbox-demo",
        },
        body: JSON.stringify({ method: "whoami" }),
      });
      expect(tamperedRes.status).toBe(403);
    } finally {
      await server.stop();
    }
  });
});
