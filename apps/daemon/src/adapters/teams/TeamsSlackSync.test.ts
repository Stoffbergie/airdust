// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { dispatchPendingOutbox } from "../../outbox/outboxDispatcher.ts";
import { cancelStagedChatMessage, stageChatMessage } from "../../store/ChatCalendarMutations.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { StoreDb } from "../../store/StoreDb.ts";
import type { MailScriptRunner } from "../mail/mailScripting.ts";
import { isTrustedSlackUrl } from "../slack/slackApi.ts";
import { sendSlackOutboxRow } from "../slack/slackSend.ts";
import {
  isSlackSessionUnlocked,
  lockSlackSession,
  unlockSlackSession,
} from "../slack/slackSessionReader.ts";
import { syncLiveSlackAsync } from "../slack/syncSlack.ts";
import { syncLiveTeamsAsync } from "./syncTeams.ts";
import { clearTeamsApiSessions, ensureTeamsSession } from "./teamsApi.ts";
import { sendTeamsOutboxRow } from "./teamsSend.ts";
import { deriveChromiumCookieKeys, isTrustedTeamsUrl } from "./tokenCrypto.ts";
import { isTeamsSessionUnlocked, lockTeamsSession, unlockTeamsSession } from "./tokenStore.ts";

const TEMP_DIRS: Array<string> = [];
const NOOP_RUNNER: MailScriptRunner = {
  runAppleScript: () => Promise.resolve({ ok: true, text: "" }),
  dispose: () => undefined,
};

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const h = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${h}.${p}.sig`;
}

function encryptV10(plain: string, password: string): Uint8Array {
  const key = deriveChromiumCookieKeys(Buffer.from(password, "utf8")).v10;
  const iv = Buffer.alloc(16, 0x20);
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", key, iv);
  const out = Buffer.concat([Buffer.from("v10"), cipher.update(plain, "utf8"), cipher.final()]);
  return new Uint8Array(out);
}

function createCookiesDb(
  dbPath: string,
  rows: ReadonlyArray<{ readonly host: string; readonly name: string; readonly value: Uint8Array }>,
): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      `CREATE TABLE cookies(host_key TEXT, name TEXT, encrypted_value BLOB, expires_utc INTEGER)`,
    );
    const ins = db.prepare(
      `INSERT INTO cookies(host_key, name, encrypted_value, expires_utc) VALUES (?, ?, ?, 9999999999)`,
    );
    for (const r of rows) ins.run(r.host, r.name, r.value);
  } finally {
    db.close();
  }
}

afterEach(() => {
  clearTeamsApiSessions();
  lockTeamsSession();
  lockSlackSession();
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir !== undefined) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Teams & Slack live sync, pinned hosts, tenant isolation, and memory-only tokens", () => {
  it("enforces strict HTTPS pinned host allowlists for Teams and Slack", () => {
    expect(isTrustedTeamsUrl("https://teams.microsoft.com/api/authsvc/v1.0/authz")).toBe(true);
    expect(isTrustedTeamsUrl("https://emea.ng.msg.teams.microsoft.com/v1/users/ME")).toBe(true);
    expect(isTrustedTeamsUrl("https://api.asm.skype.com/v1/objects")).toBe(true);
    expect(isTrustedTeamsUrl("https://chat.cloud.microsoft/v1/test")).toBe(true);
    expect(isTrustedTeamsUrl("http://teams.microsoft.com/api/authz")).toBe(false);
    expect(isTrustedTeamsUrl("https://teams.microsoft.com.evil.example/api")).toBe(false);
    expect(isTrustedTeamsUrl("https://user:pass@teams.microsoft.com/api")).toBe(false);
    expect(isTrustedTeamsUrl("https://teams.microsoft.com:8443/api")).toBe(false);

    expect(isTrustedSlackUrl("https://slack.com/api/auth.test")).toBe(true);
    expect(isTrustedSlackUrl("https://acme.slack.com/api/chat.postMessage")).toBe(true);
    expect(isTrustedSlackUrl("http://slack.com/api/auth.test")).toBe(false);
    expect(isTrustedSlackUrl("https://slack.com.evil.example/api/auth.test")).toBe(false);
    expect(isTrustedSlackUrl("https://evil.example/api/auth.test")).toBe(false);
  });

  it("unlocks Teams strictly in memory, isolates per-tenant accounts, blocks redirects/untrusted chatService, and sends via outbox", async () => {
    const dir = makeTempDir("airdust-teams-");
    const cookiesPath = NodePath.join(dir, "Cookies");
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const tokA = makeFakeJwt({
      exp: futureExp,
      tid: "tid-alpha",
      oid: "oid-1",
      upn: "dirk@alpha.test",
      name: "Dirk Alpha",
    });
    const tokB = makeFakeJwt({
      exp: futureExp,
      tid: "tid-beta",
      oid: "oid-2",
      upn: "dirk@beta.test",
      name: "Dirk Beta",
    });
    createCookiesDb(cookiesPath, [
      {
        host: "teams.microsoft.com",
        name: "authtoken",
        value: encryptV10(`Bearer%3D${tokA}`, "teams-pw"),
      },
      {
        host: "teams.microsoft.com",
        name: "authtoken",
        value: encryptV10(`Bearer%3D${tokB}`, "teams-pw"),
      },
    ]);

    expect(isTeamsSessionUnlocked()).toBe(false);
    const unlocked = await unlockTeamsSession({
      cookiesPath,
      readSafeStoragePassword: () => Promise.resolve(Buffer.from("teams-pw", "utf8")),
    });
    expect(unlocked.ok).toBe(true);
    expect(unlocked.accounts).toHaveLength(2);
    expect(isTeamsSessionUnlocked()).toBe(true);

    const badHostFetch: typeof fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            tokens: { skypeToken: makeFakeJwt({ tid: "tid-alpha", skypeid: "orgid:oid-1" }) },
            regionGtms: { chatService: "https://evil.example" },
          }),
          { status: 200 },
        ),
      );
    await expect(
      ensureTeamsSession("tid-alpha", "oid-1", {
        fetchImpl: badHostFetch,
        tokenStoreDeps: { cookiesPath },
      }),
    ).rejects.toThrow("untrusted chatService");

    const redirectFetch: typeof fetch = () =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: "https://evil.example" } }),
      );
    await expect(
      ensureTeamsSession("tid-alpha", "oid-1", {
        fetchImpl: redirectFetch,
        tokenStoreDeps: { cookiesPath },
      }),
    ).rejects.toThrow("Refused redirect");

    const skypeAlpha = makeFakeJwt({ tid: "tid-alpha", skypeid: "orgid:oid-1" });
    const skypeBeta = makeFakeJwt({ tid: "tid-beta", skypeid: "orgid:oid-2" });
    const sentUrls: Array<string> = [];
    const mockFetch: typeof fetch = (input, init) => {
      expect(init?.redirect).toBe("error");
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/authz")) {
        const authHdr = new Headers(init?.headers).get("Authorization") ?? "";
        const skypeToken = authHdr.includes(tokA) ? skypeAlpha : skypeBeta;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tokens: { skypeToken, expiresIn: 3600 },
              regionGtms: { chatService: "https://emea.ng.msg.teams.microsoft.com" },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/v1/users/ME/conversations?")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              conversations: [
                {
                  id: "19:chan-general@thread.tacv2",
                  threadProperties: { threadType: "topic", topic: "general", memberCount: 5 },
                  lastMessage: {
                    content: "<p>Hello team</p>",
                    originalarrivaltime: "2026-12-17T08:00:00Z",
                  },
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes("/messages?") && init?.method === "GET") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              messages: [
                {
                  id: "1734422400000",
                  messagetype: "RichText/Html",
                  content: "<p>Ship v0.2.0</p>",
                  imdisplayname: "Annelie",
                  from: "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/contacts/8:orgid:ann",
                  originalarrivaltime: "2026-12-17T08:00:00Z",
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/messages") && init?.method === "POST") {
        sentUrls.push(url);
        return Promise.resolve(
          new Response(JSON.stringify({ OriginalArrivalTime: 1734422500000 }), { status: 201 }),
        );
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    };

    const dbPath = NodePath.join(dir, "store.sqlite");
    const store = new StoreDb({ dbPath, allowSend: true });
    try {
      store.upsertAccount({
        id: "teams:local:detected",
        source: "teams",
        displayName: "Microsoft Teams (unlock to sync)",
        label: "Teams",
        address: "Local Teams 2 cache",
        isPersonal: false,
        freshness: "stale",
        enabled: true,
      });
      await syncLiveTeamsAsync(store, undefined, {
        fetchImpl: mockFetch,
        tokenStoreDeps: { cookiesPath },
      });
      expect(sqlAll(store.db, `SELECT id FROM containers`)).toHaveLength(2);
      expect(sqlAll(store.db, `SELECT id FROM items`)).toHaveLength(2);

      const accIds = sqlAll<{ readonly id: string }>(
        store.db,
        `SELECT id FROM accounts ORDER BY id`,
      ).map((r) => r.id);
      expect(accIds).toEqual(["teams:tid-alpha:oid-1", "teams:tid-beta:oid-2"]);

      const dbBytes = NodeFS.readFileSync(dbPath).toString("latin1");
      expect(dbBytes.includes(tokA)).toBe(false);
      expect(dbBytes.includes(skypeAlpha)).toBe(false);

      const staged = stageChatMessage(store, {
        channelId: "teams:tid-alpha:oid-1:19:chan-general@thread.tacv2",
        body: "Live Teams reply",
      });
      expect(staged.state).toBe("pending_undo");
      const dispatched = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        chatSender: (row) =>
          sendTeamsOutboxRow(store, row, () => undefined, {
            fetchImpl: mockFetch,
            tokenStoreDeps: { cookiesPath },
          }),
      });
      expect(dispatched.confirmed).toBe(1);
      expect(sentUrls).toHaveLength(1);

      const crossTenant = await sendTeamsOutboxRow(
        store,
        {
          id: "outbox-cross",
          accountId: "teams:tid-beta:oid-2",
          accountAddress: "dirk@beta.test",
          kind: "chat_message",
          payload: {
            channelId: "teams:tid-alpha:oid-1:19:chan-general@thread.tacv2",
            body: "Spoof",
          },
        },
        () => undefined,
        { fetchImpl: mockFetch, tokenStoreDeps: { cookiesPath } },
      );
      expect(crossTenant).toEqual({ status: "failed", reason: "error:channel_account_mismatch" });
    } finally {
      store.close();
    }
  });

  it("unlocks Slack Desktop in memory, isolates workspaces, never persists tokens, and dispatches chat.postMessage", async () => {
    const dir = makeTempDir("airdust-slack-");
    const slackRoot = NodePath.join(dir, "Slack");
    const leveldbDir = NodePath.join(slackRoot, "Local Storage", "leveldb");
    NodeFS.mkdirSync(leveldbDir, { recursive: true });
    const dCookie = "xoxd-secret-cookie-value-123";
    const xoxc1 = "xoxc-111-222-333-aabbccddeeff0011";
    createCookiesDb(NodePath.join(slackRoot, "Cookies"), [
      { host: ".slack.com", name: "d", value: encryptV10(`prefix32bytes${dCookie}`, "slack-pw") },
    ]);
    NodeFS.writeFileSync(NodePath.join(leveldbDir, "000001.ldb"), `noise "${xoxc1}" more`);

    const postedBodies: Array<string> = [];
    const mockFetch: typeof fetch = (input, init) => {
      expect(init?.redirect).toBe("error");
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth.test")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              team_id: "T100",
              team: "Acme",
              user_id: "U1",
              user: "dirk",
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/users.conversations")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              channels: [
                { id: "C10", name: "engineering", topic: { value: "Builds" }, num_members: 8 },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/client.counts")) {
        const latest = String(Date.now() / 1000);
        const channels = [{ id: "C10", latest, last_read: "0", has_unreads: true }];
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, channels }), { status: 200 }),
        );
      }
      if (url.endsWith("/conversations.history")) {
        const longBody = `Deploy ready <@U1> ${"x".repeat(240)}`;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              messages: [
                {
                  ts: "1734422400.000100",
                  user: "U2",
                  text: longBody,
                  reply_count: 1,
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/conversations.replies")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              messages: [
                { ts: "1734422400.000100", user: "U2", text: "root" },
                {
                  ts: "1734422410.000101",
                  thread_ts: "1734422400.000100",
                  user: "U2",
                  text: "Reply in Slack thread",
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }
      if (url.endsWith("/users.info")) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, user: { profile: { display_name: "Maya" } } }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith("/chat.postMessage")) {
        postedBodies.push(String(init?.body ?? ""));
        return Promise.resolve(JSON.stringify({ ok: true, ts: "1734422500.000200" })).then(
          (body) => new Response(body, { status: 200 }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: false, error: "not_found" }), { status: 404 }),
      );
    };

    expect(isSlackSessionUnlocked()).toBe(false);
    const unlocked = await unlockSlackSession({
      slackRoot,
      readSafeStoragePassword: () => Promise.resolve(Buffer.from("slack-pw", "utf8")),
      apiDeps: { fetchImpl: mockFetch },
    });
    expect(unlocked.ok).toBe(true);
    expect(unlocked.workspaces).toHaveLength(1);

    const dbPath = NodePath.join(dir, "store.sqlite");
    const store = new StoreDb({ dbPath, allowSend: true });
    try {
      await syncLiveSlackAsync(store, undefined, { fetchImpl: mockFetch });
      expect(sqlAll(store.db, `SELECT id FROM accounts`)).toHaveLength(1);
      expect(sqlAll(store.db, `SELECT id FROM containers`)).toHaveLength(1);
      expect(sqlAll(store.db, `SELECT id FROM items`)).toHaveLength(2);

      const rootRow = sqlGet<{ readonly snippet: string; readonly reply_count: number }>(
        store.db,
        `SELECT snippet, reply_count FROM items WHERE id = ?`,
        "slack-msg:slack:T100:U1:C10:1734422400.000100",
      );
      expect(rootRow?.snippet.length).toBeGreaterThan(220);
      expect(rootRow?.reply_count).toBe(1);
      const inboxRow = sqlGet<{
        readonly id: string;
        readonly kind: string;
        readonly channel_id: string;
      }>(
        store.db,
        `SELECT id, kind, channel_id FROM inbox_items WHERE id = ?`,
        "chat-inbox:slack:T100:U1:C10",
      );
      expect(inboxRow).toEqual({
        id: "chat-inbox:slack:T100:U1:C10",
        kind: "channel",
        channel_id: "slack:T100:U1:C10",
      });
      store.db
        .prepare(
          `INSERT INTO source_settings(id, config_json, updated_at)
           VALUES ('default', '{"slack":{"startMode":"zero"}}', ?)
           ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json`,
        )
        .run(Date.now());
      store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run("chat-inbox:slack:T100:U1:C10");
      await syncLiveSlackAsync(store, undefined, { fetchImpl: mockFetch });
      expect(
        sqlGet(store.db, `SELECT id FROM inbox_items WHERE id = ?`, "chat-inbox:slack:T100:U1:C10"),
      ).toBeUndefined();

      const dbBytes = NodeFS.readFileSync(dbPath).toString("latin1");
      expect(dbBytes.includes(xoxc1)).toBe(false);
      expect(dbBytes.includes(dCookie)).toBe(false);

      const staged = stageChatMessage(store, {
        channelId: "slack:T100:U1:C10",
        body: "Live Slack reply",
      });
      const dispatched = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        chatSender: (row) =>
          sendSlackOutboxRow(store, row, () => undefined, { fetchImpl: mockFetch }),
      });
      expect(dispatched.confirmed).toBe(1);
      expect(postedBodies).toHaveLength(1);
      const outRow = sqlGet<{ readonly state: string; readonly provider_ref: string }>(
        store.db,
        `SELECT state, provider_ref FROM outbox WHERE id = ?`,
        staged.outboxId,
      );
      expect(outRow).toEqual({ state: "confirmed", provider_ref: "slack:1734422500.000200" });

      const reconciled = sqlGet<{ readonly id: string; readonly flags_mask: number }>(
        store.db,
        `SELECT id, flags_mask FROM items WHERE id = ?`,
        "slack-msg:slack:T100:U1:C10:1734422500.000200",
      );
      expect(reconciled).toBeDefined();
      expect((reconciled?.flags_mask ?? 0) & 64).toBe(0);
      expect(sqlGet(store.db, `SELECT id FROM items WHERE id = ?`, staged.itemId)).toBeUndefined();

      const toCancel = stageChatMessage(store, {
        channelId: "slack:T100:U1:C10",
        body: "Undo me",
      });
      expect(cancelStagedChatMessage(store, { outboxId: toCancel.outboxId })).toEqual({
        cancelled: true,
        body: "Undo me",
      });
      expect(
        sqlGet(store.db, `SELECT id FROM items WHERE id = ?`, toCancel.itemId),
      ).toBeUndefined();

      const uncertainStaged = stageChatMessage(store, {
        channelId: "slack:T100:U1:C10",
        body: "Offline send",
      });
      await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        chatSender: () => Promise.resolve({ status: "uncertain", reason: "network_timeout" }),
      });
      const uncertainItem = sqlGet<{ readonly flags_mask: number }>(
        store.db,
        `SELECT flags_mask FROM items WHERE id = ?`,
        uncertainStaged.itemId,
      );
      expect((uncertainItem?.flags_mask ?? 0) & 64).toBe(64);

      const definiteFail = await sendSlackOutboxRow(
        store,
        {
          id: "outbox-not-in-chan",
          accountId: "slack:T100:U1",
          accountAddress: "dirk",
          kind: "chat_message",
          payload: { channelId: "slack:T100:U1:C10", body: "Blocked" },
        },
        () => undefined,
        {
          fetchImpl: () =>
            Promise.resolve(
              new Response(JSON.stringify({ ok: false, error: "not_in_channel" }), { status: 200 }),
            ),
        },
      );
      expect(definiteFail).toEqual({ status: "failed", reason: "error:not_in_channel" });

      const attRejected = await sendSlackOutboxRow(
        store,
        {
          id: "outbox-att",
          accountId: "slack:T100:U1",
          accountAddress: "dirk",
          kind: "chat_message",
          payload: { channelId: "slack:T100:U1:C10", body: "Hi", attachmentNames: ["doc.pdf"] },
        },
        () => undefined,
        { fetchImpl: mockFetch },
      );
      expect(attRejected).toEqual({ status: "failed", reason: "error:attachments_unsupported" });
    } finally {
      store.close();
    }
  });
});
