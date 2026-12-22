// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { parseEmlxBuffer } from "../adapters/mail/emlxParser.ts";
import {
  captureSparseMailSnapshot,
  diffSparseMailSnapshots,
} from "../adapters/mail/envelopeReader.ts";
import { syncNotesFromDisk } from "../adapters/syncNotesReminders.ts";
import { DaemonServer } from "../server/DaemonServer.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { runScopedSearch } from "./SearchEngine.ts";
import { StoreDb } from "./StoreDb.ts";

const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sendHttpRaw(options: {
  readonly port?: number;
  readonly socketPath?: string;
  readonly path: string;
  readonly method: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      {
        host: options.socketPath === undefined ? "127.0.0.1" : undefined,
        port: options.port,
        socketPath: options.socketPath,
        path: options.path,
        method: options.method,
        headers: options.headers,
      },
      (res) => {
        const chunks: Array<Buffer> = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Live mode isolation & loopback security boundary", () => {
  it("never seeds fixture chats, calendar events, or demo tokens in live mode", async () => {
    const dir = makeTempDir("airdust-live-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "live",
      allowSend: false,
      macSecret: "1".repeat(64),
      port: 0,
      syncIntervalMs: 0,
    });
    const addr = await server.start();
    try {
      const conns = sqlGet<{ readonly c: number }>(
        server.runtime.store.db,
        `SELECT count(*) AS c FROM connections`,
      );
      const chats = sqlGet<{ readonly c: number }>(
        server.runtime.store.db,
        `SELECT count(*) AS c FROM containers`,
      );
      const events = sqlGet<{ readonly c: number }>(
        server.runtime.store.db,
        `SELECT count(*) AS c FROM calendar_events`,
      );
      expect(conns?.c).toBe(0);
      expect(chats?.c).toBe(0);
      expect(events?.c).toBe(0);

      const demoAttempt = await sendHttpRaw({
        socketPath: addr.socketPath,
        path: "/local/call",
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer tok-inbox-demo",
        },
        body: JSON.stringify({ method: "whoami" }),
      });
      expect(demoAttempt.status).toBe(403);
    } finally {
      await server.stop();
    }
  });

  it("rejects foreign Origin, wrong Host, text/plain CSRF, and missing UI token on /api/rpc", async () => {
    const dir = makeTempDir("airdust-auth-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "local-fixtures",
      allowSend: false,
      port: 0,
    });
    const addr = await server.start();
    try {
      const noToken = await sendHttpRaw({
        port: addr.port,
        path: "/api/rpc",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "workspace.snapshot" }),
      });
      expect(noToken.status).toBe(401);

      const evilOrigin = await sendHttpRaw({
        port: addr.port,
        path: "/api/rpc",
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          "x-airdust-ui-token": addr.uiToken,
        },
        body: JSON.stringify({ method: "workspace.snapshot" }),
      });
      expect(evilOrigin.status).toBe(403);

      const evilHost = await sendHttpRaw({
        port: addr.port,
        path: "/api/rpc",
        method: "POST",
        headers: {
          host: "evil.example",
          "content-type": "application/json",
          "x-airdust-ui-token": addr.uiToken,
        },
        body: JSON.stringify({ method: "workspace.snapshot" }),
      });
      expect(evilHost.status).toBe(403);

      const textPlain = await sendHttpRaw({
        port: addr.port,
        path: "/api/rpc",
        method: "POST",
        headers: {
          "content-type": "text/plain",
          "x-airdust-ui-token": addr.uiToken,
        },
        body: JSON.stringify({ method: "workspace.snapshot" }),
      });
      expect(textPlain.status).toBe(415);
    } finally {
      await server.stop();
    }
  });

  it("mints usable one-time hashed agent tokens, verifies full 7-field MAC, and signs a private account the user chose", async () => {
    const dir = makeTempDir("airdust-agent-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "local-fixtures",
      allowSend: false,
      port: 0,
    });
    const addr = await server.start();
    try {
      const minted = (await server.runtime.dispatchUiRpc("agents.connect", {
        clientLabel: "Codex Test",
        accountIds: ["mail:dirk@tidewell.co"],
      })) as { readonly agentId: string; readonly token: string };
      expect(minted.token.startsWith("ad_")).toBe(true);

      const omitted = (await server.runtime.dispatchUiRpc("agents.connect", {
        clientLabel: "Omitted Test",
      })) as { readonly agentId: string; readonly token: string };
      const omittedRow = sqlGet<{ readonly account_ids_json: string }>(
        server.runtime.store.db,
        `SELECT account_ids_json FROM connections WHERE id = ?`,
        omitted.agentId,
      );
      expect(omittedRow?.account_ids_json).toBe("[]");

      const stored = sqlGet<{ readonly token_hash: string }>(
        server.runtime.store.db,
        `SELECT token_hash FROM connections WHERE id = ?`,
        minted.agentId,
      );
      expect(stored?.token_hash).not.toBe(minted.token);

      const okWhoami = await sendHttpRaw({
        socketPath: addr.socketPath,
        path: "/local/call",
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${minted.token}`,
        },
        body: JSON.stringify({ method: "whoami" }),
      });
      expect(okWhoami.status).toBe(200);
      expect(okWhoami.body).toContain(minted.agentId);

      server.runtime.store.db
        .prepare(`UPDATE connections SET send_policy = 'any' WHERE id = ?`)
        .run(minted.agentId);
      const tampered = await sendHttpRaw({
        socketPath: addr.socketPath,
        path: "/local/call",
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${minted.token}`,
        },
        body: JSON.stringify({ method: "whoami" }),
      });
      expect(tampered.status).toBe(403);

      await expect(
        server.runtime.dispatchUiRpc("agents.setAccount", {
          agentId: minted.agentId,
          accountId: "mail:dirk@tidewell.co",
          enabled: false,
        }),
      ).rejects.toThrow(/changed outside Airdust/);

      const other = (await server.runtime.dispatchUiRpc("agents.connect", {
        clientLabel: "Private Test",
        accountIds: ["mail:dirk@stoffberg.dev"],
      })) as { readonly agentId: string };
      const granted = sqlGet<{ readonly account_ids_json: string }>(
        server.runtime.store.db,
        `SELECT account_ids_json FROM connections WHERE id = ?`,
        other.agentId,
      );
      expect(granted?.account_ids_json).toBe('["mail:dirk@stoffberg.dev"]');
    } finally {
      await server.stop();
    }
  });
});

describe("Transactional safety, scoping, MIME parsing, and restart durability", () => {
  it("enforces idempotent draft approval, channel thread ownership, calendar move, and snooze wake-up", async () => {
    const dir = makeTempDir("airdust-mut-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "local-fixtures",
      allowSend: false,
      port: 0,
    });
    await server.start();
    try {
      const first = await server.runtime.dispatchUiRpc("drafts.stageApprove", {
        inboxId: "draft-daniel",
      });
      const second = await server.runtime.dispatchUiRpc("drafts.stageApprove", {
        inboxId: "draft-daniel",
      });
      expect(first).not.toBeNull();
      expect(second).toBeNull();

      const wrongReplies = (await server.runtime.dispatchUiRpc("chat.getThread", {
        channelId: "slack-engineering",
        parentId: "m2",
      })) as Array<unknown>;
      expect(wrongReplies.length).toBe(0);

      await expect(
        server.runtime.dispatchUiRpc("chat.stageMessage", {
          channelId: "slack-engineering",
          parentId: "m2",
          body: "cross-channel attack",
        }),
      ).rejects.toThrow(/does not belong/);

      await server.runtime.dispatchUiRpc("calendar.upsertEvent", {
        id: "ev-arch",
        title: "Architecture sync",
        calendarId: "personal",
        dayOfMonth: 8,
        startHour: 10.5,
        durationMinutes: 45,
      });
      const moved = sqlGet<{ readonly account_id: string }>(
        server.runtime.store.db,
        `SELECT account_id FROM calendar_events WHERE id = 'ev-arch'`,
      );
      expect(moved?.account_id).toBe("calendar:personal");

      await server.runtime.dispatchUiRpc("inbox.snooze", {
        id: "mail-501",
        label: "Expired",
        wakeAt: server.runtime.nowMs() - 60_000,
      });
      await server.runtime.dispatchUiRpc("workspace.snapshot", {});
      const woke = sqlGet<{ readonly state: string }>(
        server.runtime.store.db,
        `SELECT state FROM inbox_items WHERE id = 'mail-501'`,
      );
      expect(woke?.state).toBe("open");

      await expect(
        server.runtime.dispatchUiRpc("sources.saveConfig", { sourceId: "bogus", patch: {} }),
      ).rejects.toThrow(/Invalid sourceId/);

      await expect(server.runtime.dispatchUiRpc("constructor", {})).rejects.toThrow(
        /Unknown RPC method/,
      );

      await server.runtime.dispatchUiRpc("inbox.undo", {
        id: "draft-daniel",
        outboxId: (first as { readonly outboxId: string }).outboxId,
      });
      const reopenedDraft = sqlGet<{ readonly state: string }>(
        server.runtime.store.db,
        `SELECT state FROM drafts WHERE inbox_id = 'draft-daniel'`,
      );
      expect(reopenedDraft?.state).toBe("pending_review");
    } finally {
      await server.stop();
    }
  });

  it("purges locked Apple Note plaintext from FTS5 and allocates collision-free rowids across restart", () => {
    const dir = makeTempDir("airdust-notes-rowid-");
    const notesDbPath = NodePath.join(dir, "NoteStore.sqlite");
    const ndb = new DatabaseSync(notesDbPath);
    ndb.exec(`
      CREATE TABLE ZICCLOUDSYNCINGOBJECT (
        Z_PK INTEGER PRIMARY KEY, ZIDENTIFIER TEXT, ZTITLE1 TEXT, ZTITLE2 TEXT,
        ZFOLDER INTEGER, ZMODIFICATIONDATE1 REAL, ZISPASSWORDPROTECTED INTEGER, ZMARKEDFORDELETION INTEGER
      );
      CREATE TABLE ZICNOTEDATA (Z_PK INTEGER PRIMARY KEY, ZNOTE INTEGER, ZDATA BLOB);
      INSERT INTO ZICCLOUDSYNCINGOBJECT VALUES (1, 'f1', NULL, 'Work', NULL, 0, 0, 0);
      INSERT INTO ZICCLOUDSYNCINGOBJECT VALUES (2, 'n-secret', 'Secret Plan', NULL, 1, 100, 0, 0);
      INSERT INTO ZICCLOUDSYNCINGOBJECT VALUES (3, 'n-secret-2', 'Secret Plan 2', NULL, 1, 101, 0, 0);
    `);
    const textBytes = Buffer.from("Secret Plan\nUltraConfidentialPhrase", "utf8");
    const body = Buffer.concat([Buffer.from([0x12, textBytes.length]), textBytes]);
    const inner = Buffer.concat([Buffer.from([0x1a, body.length]), body]);
    const outer = Buffer.concat([Buffer.from([0x12, inner.length]), inner]);
    ndb.prepare(`INSERT INTO ZICNOTEDATA VALUES (1, 2, ?)`).run(outer);
    ndb.prepare(`INSERT INTO ZICNOTEDATA VALUES (2, 3, ?)`).run(outer);

    const storePath = NodePath.join(dir, "store.sqlite");
    const s1 = new StoreDb({ dbPath: storePath, allowSend: false });
    syncNotesFromDisk(s1, notesDbPath);
    const notesSeq = s1.getAccountSeq("notes:icloud") ?? 1;
    const beforeLock = runScopedSearch(s1.db, {
      query: "UltraConfidentialPhrase",
      allowedAccounts: [{ id: "notes:icloud", seq: notesSeq }],
    });
    expect(beforeLock.bestMatch).toBeDefined();

    ndb.exec(`UPDATE ZICCLOUDSYNCINGOBJECT SET ZISPASSWORDPROTECTED = 1 WHERE Z_PK IN (2, 3)`);
    syncNotesFromDisk(s1, notesDbPath);
    const afterLock = runScopedSearch(s1.db, {
      query: "UltraConfidentialPhrase",
      allowedAccounts: [{ id: "notes:icloud", seq: notesSeq }],
    });
    expect(afterLock.bestMatch).toBeUndefined();
    expect(afterLock.related.length).toBe(0);

    const fixedTs = Date.UTC(2026, 11, 8, 10, 0, 0);
    s1.upsertItem({
      id: "same-sec-1",
      accountId: "notes:icloud",
      source: "notes",
      kind: "note",
      threadId: "t1",
      externalId: "e1",
      globalKey: "g1",
      senderSubjectId: "s",
      senderName: "N",
      senderEmail: "",
      senderInitials: "N",
      senderTint: "a",
      createdAt: fixedTs,
      subject: "First",
      snippet: "First",
      bodyText: "First",
      bodyState: 1,
    });
    s1.close();

    const s2 = new StoreDb({ dbPath: storePath, allowSend: false });
    s2.upsertItem({
      id: "same-sec-2",
      accountId: "notes:icloud",
      source: "notes",
      kind: "note",
      threadId: "t2",
      externalId: "e2",
      globalKey: "g2",
      senderSubjectId: "s",
      senderName: "N",
      senderEmail: "",
      senderInitials: "N",
      senderTint: "a",
      createdAt: fixedTs,
      subject: "Second",
      snippet: "Second",
      bodyText: "Second",
      bodyState: 1,
    });
    const rows = sqlAll<{ readonly id: string }>(
      s2.db,
      `SELECT id FROM items WHERE id IN ('same-sec-1', 'same-sec-2')`,
    );
    expect(rows.length).toBe(2);
    s2.close();
    ndb.close();
  });

  it("decodes nested multipart/alternative base64 MIME and compares label tuples numerically", () => {
    const raw = [
      'Content-Type: multipart/mixed; boundary="OUTER"',
      "",
      "--OUTER",
      'Content-Type: multipart/alternative; boundary="INNER"',
      "",
      "--INNER",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from("Hello nested MIME world!").toString("base64"),
      "--INNER--",
      "--OUTER--",
    ].join("\r\n");
    const parsed = parseEmlxBuffer(Buffer.from(`${String(Buffer.byteLength(raw))}\n${raw}\n`));
    expect(parsed.textBody).toBe("Hello nested MIME world!");

    const dir = makeTempDir("airdust-lbl-");
    const envPath = NodePath.join(dir, "Envelope Index");
    const db = new DatabaseSync(envPath);
    db.exec(`
      CREATE TABLE messages (ROWID INTEGER PRIMARY KEY, mailbox INTEGER, read INTEGER, deleted INTEGER, flagged INTEGER);
      CREATE TABLE labels (message_id INTEGER, mailbox_id INTEGER);
      INSERT INTO messages VALUES (9, 1, 1, 0, 0), (10, 1, 1, 0, 0);
      INSERT INTO labels VALUES (9, 1), (10, 1);
    `);
    const snap1 = captureSparseMailSnapshot(envPath);
    db.exec(`DELETE FROM labels WHERE message_id = 9`);
    const snap2 = captureSparseMailSnapshot(envPath);
    db.close();
    expect(diffSparseMailSnapshots(snap1, snap2).labelChanges).toBe(1);
  });
});
