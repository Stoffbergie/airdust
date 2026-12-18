// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { dispatchPendingOutbox } from "../../outbox/outboxDispatcher.ts";
import { stageChatMessage } from "../../store/ChatCalendarMutations.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { StoreDb } from "../../store/StoreDb.ts";
import { unlockAndSyncSlack } from "../chatSyncCoordinator.ts";
import type { MailScriptRunner } from "../mail/mailScripting.ts";
import { deriveChromiumAesKey } from "../teams/tokenCrypto.ts";
import { decompressSnappy, extractLeveldbTableBlocks } from "./slackLeveldbBinary.ts";
import { extractSlackLocalStorageData } from "./slackLocalStorage.ts";
import { sendSlackOutboxRow } from "./slackSend.ts";
import { lockSlackSession, unlockSlackSession } from "./slackSessionReader.ts";
import { syncLiveSlackAsync } from "./syncSlack.ts";

const TEMP_DIRS: Array<string> = [];
const NOOP_RUNNER: MailScriptRunner = {
  runAppleScript: () => Promise.resolve({ ok: true, text: "" }),
  dispose: () => undefined,
};
const TOKEN_ORG = "xoxc-1111111111-2222222222-3333333333-aabbccddeeff0011";
const TOKEN_SECOND = "xoxc-4444444444-5555555555-6666666666-1122334455667788";
const D_COOKIE = "xoxd-grid-cookie-value-999";

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

function encodeVarint(value: number): Buffer {
  const bytes: Array<number> = [];
  let v = value;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function encodeSnappyLiteral(data: Uint8Array): Buffer {
  const len = data.length;
  if (len <= 60) {
    return Buffer.concat([Buffer.from([(len - 1) << 2]), data]);
  }
  const n = len - 1;
  if (n < 256) {
    return Buffer.concat([Buffer.from([60 << 2, n]), data]);
  }
  return Buffer.concat([Buffer.from([61 << 2, n & 0xff, (n >>> 8) & 0xff]), data]);
}

function encodeSnappyCopy1(len: number, offset: number): Buffer {
  const tag = 1 | ((len - 4) << 2) | ((offset >>> 3) & 0xe0);
  return Buffer.from([tag, offset & 0xff]);
}

function buildSnappyCompressedTwoTokenBlock(prefix: string, tailA: string, tailB: string): Buffer {
  const full = `${prefix}${tailA}","b":"${prefix}${tailB}"}`;
  const fullBuf = Buffer.from(full, "utf8");
  const lit1 = Buffer.from(`${prefix}${tailA}","b":"`, "utf8");
  const copyOffset = lit1.length;
  const copyLen = prefix.length;
  const lit2 = Buffer.from(`${tailB}"}`, "utf8");
  return Buffer.concat([
    encodeVarint(fullBuf.length),
    encodeSnappyLiteral(lit1),
    encodeSnappyCopy1(copyLen, copyOffset),
    encodeSnappyLiteral(lit2),
  ]);
}

function buildLeveldbTableWithSnappyData(compressedData: Buffer): Buffer {
  const dataTrailer = Buffer.from([0x01, 0, 0, 0, 0]);
  const dataHandle = Buffer.concat([encodeVarint(0), encodeVarint(compressedData.length)]);
  const indexEntry = Buffer.concat([
    encodeVarint(0),
    encodeVarint(1),
    encodeVarint(dataHandle.length),
    Buffer.from("k"),
    dataHandle,
  ]);
  const indexRestarts = Buffer.alloc(8);
  indexRestarts.writeUInt32LE(0, 0);
  indexRestarts.writeUInt32LE(1, 4);
  const indexBlock = Buffer.concat([indexEntry, indexRestarts]);
  const indexOffset = compressedData.length + dataTrailer.length;
  const indexTrailer = Buffer.from([0x00, 0, 0, 0, 0]);
  const metaHandle = Buffer.concat([encodeVarint(0), encodeVarint(0)]);
  const indexHandle = Buffer.concat([encodeVarint(indexOffset), encodeVarint(indexBlock.length)]);
  const footer = Buffer.alloc(48);
  Buffer.concat([metaHandle, indexHandle]).copy(footer, 0);
  Buffer.from([0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb]).copy(footer, 40);
  return Buffer.concat([compressedData, dataTrailer, indexBlock, indexTrailer, footer]);
}

function encryptV10(plain: string, password: string): Uint8Array {
  const key = deriveChromiumAesKey(Buffer.from(password, "utf8"));
  const iv = Buffer.alloc(16, 0x20);
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", key, iv);
  return new Uint8Array(
    Buffer.concat([Buffer.from("v10"), cipher.update(plain, "utf8"), cipher.final()]),
  );
}

function createSlackCookiesDb(dbPath: string, cookiePlain: string, password: string): void {
  NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      `CREATE TABLE cookies(host_key TEXT, name TEXT, encrypted_value BLOB, expires_utc INTEGER)`,
    );
    db.prepare(
      `INSERT INTO cookies(host_key, name, encrypted_value, expires_utc) VALUES (?, ?, ?, 9999999999)`,
    ).run(".slack.com", "d", encryptV10(cookiePlain, password));
  } finally {
    db.close();
  }
}

function readFormParams(init?: RequestInit): URLSearchParams {
  return new URLSearchParams(typeof init?.body === "string" ? init.body : "");
}

function jsonResponse(payload: Record<string, unknown>, status = 200): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(payload), { status }));
}

function createMultiWorkspaceSlackRoot(dir: string): string {
  const slackRoot = NodePath.join(dir, "Slack");
  const leveldbDir = NodePath.join(slackRoot, "Local Storage", "leveldb");
  const storageDir = NodePath.join(slackRoot, "storage");
  NodeFS.mkdirSync(leveldbDir, { recursive: true });
  NodeFS.mkdirSync(storageDir, { recursive: true });
  createSlackCookiesDb(NodePath.join(slackRoot, "Network", "Cookies"), D_COOKIE, "slack-pw");
  const snappyBlock = buildSnappyCompressedTwoTokenBlock(
    "xoxc-",
    "1111111111-2222222222-3333333333-aabbccddeeff0011",
    "4444444444-5555555555-6666666666-1122334455667788",
  );
  const ldb = buildLeveldbTableWithSnappyData(snappyBlock);
  NodeFS.writeFileSync(NodePath.join(leveldbDir, "000005.ldb"), ldb);
  NodeFS.writeFileSync(
    NodePath.join(storageDir, "root-state.json"),
    JSON.stringify({
      workspaces: {
        T088HINT: { id: "T088HINT", name: "Cohere Hint", enterprise_id: "E088HBMUEB0" },
      },
    }),
  );
  return slackRoot;
}

function createEnterpriseGridMockFetch(records: {
  readonly seenConversationTeamIds: Array<string>;
  readonly seenHistoryTeamIds: Array<string>;
  readonly seenPostBodies: Array<string>;
}): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const auth = new Headers(init?.headers).get("Authorization") ?? "";
    const params = readFormParams(init);
    if (url.endsWith("/auth.test")) {
      return auth.includes(TOKEN_ORG)
        ? jsonResponse({
            ok: true,
            team_id: "E088HBMUEB0",
            enterprise_id: "E088HBMUEB0",
            is_enterprise_install: true,
            team: "Cohere Health",
            user_id: "U07HFD6PG3C",
            user: "dirk.beukes",
          })
        : jsonResponse({
            ok: true,
            team_id: "T900",
            team: "Virtasant",
            user_id: "U900",
            user: "dirk",
          });
    }
    if (url.endsWith("/auth.teams.list")) {
      return jsonResponse({
        ok: true,
        teams: [
          { id: "T088ENG", name: "Cohere Eng" },
          { id: "T088OPS", name: "Cohere Ops" },
        ],
      });
    }
    if (url.endsWith("/users.conversations")) {
      if (auth.includes(TOKEN_ORG)) {
        const teamId = params.get("team_id") ?? "";
        if (!teamId.startsWith("T")) {
          return jsonResponse({ ok: false, error: "missing_argument", arg: "team_id" });
        }
        records.seenConversationTeamIds.push(teamId);
        if (teamId === "T088ENG") {
          return jsonResponse({
            ok: true,
            channels: [
              { id: "C_ENG", name: "platform", topic: { value: "Core" }, num_members: 12 },
              { id: "C_SHARED", name: "all-cohere", num_members: 40 },
            ],
          });
        }
        return jsonResponse({
          ok: true,
          channels: [{ id: "C_SHARED", name: "all-cohere", num_members: 40 }],
        });
      }
      return jsonResponse({
        ok: true,
        channels: [{ id: "C_VIRT", name: "general", num_members: 6 }],
      });
    }
    if (url.endsWith("/conversations.history")) {
      const teamId = params.get("team_id");
      if (auth.includes(TOKEN_ORG) && teamId !== null) {
        records.seenHistoryTeamIds.push(teamId);
      }
      return jsonResponse({
        ok: true,
        messages: [
          {
            ts: "1734422400.000100",
            user: "U_PEER",
            text: "Enterprise Grid hello <@U07HFD6PG3C>",
            reply_count: 1,
          },
        ],
      });
    }
    if (url.endsWith("/conversations.replies")) {
      return jsonResponse({
        ok: true,
        messages: [
          { ts: "1734422400.000100", user: "U_PEER", text: "root" },
          {
            ts: "1734422410.000101",
            thread_ts: "1734422400.000100",
            user: "U_PEER",
            text: "Reply",
          },
        ],
      });
    }
    if (url.endsWith("/users.info")) {
      return jsonResponse({ ok: true, user: { profile: { display_name: "Sam" } } });
    }
    if (url.endsWith("/chat.postMessage")) {
      records.seenPostBodies.push(params.toString());
      return jsonResponse({ ok: true, ts: "1734422500.000200" });
    }
    return jsonResponse({ ok: false, error: "not_found" }, 404);
  };
}

afterEach(() => {
  lockSlackSession();
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir !== undefined) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slack Enterprise Grid and multi-workspace Desktop syncing", () => {
  it("decompresses Snappy LevelDB SSTables, UTF-16LE entries, and root-state hints", () => {
    const snappyBlock = buildSnappyCompressedTwoTokenBlock(
      "xoxc-",
      "1111111111-2222222222-3333333333-aabbccddeeff0011",
      "4444444444-5555555555-6666666666-1122334455667788",
    );
    expect(snappyBlock.toString("latin1").includes(TOKEN_SECOND)).toBe(false);
    const decompressed = decompressSnappy(snappyBlock);
    expect(decompressed).toBeDefined();
    expect(Buffer.from(decompressed ?? []).toString("utf8")).toContain(TOKEN_SECOND);

    const ldb = buildLeveldbTableWithSnappyData(snappyBlock);
    expect(extractLeveldbTableBlocks(ldb)).toHaveLength(1);

    const dir = makeTempDir("airdust-slack-utf16-");
    const slackRoot = createMultiWorkspaceSlackRoot(dir);
    const utf16Token = "xoxc-7777777777-8888888888-9999999999-fedcba9876543210";
    const utf16Config = Buffer.from(
      JSON.stringify({
        teams: { T_UTF16: { id: "T_UTF16", token: utf16Token, enterprise_id: "E088HBMUEB0" } },
      }),
      "utf16le",
    );
    NodeFS.writeFileSync(
      NodePath.join(slackRoot, "Local Storage", "leveldb", "000006.log"),
      Buffer.concat([Buffer.from([0x00]), utf16Config]),
    );

    const extracted = extractSlackLocalStorageData(slackRoot);
    expect(extracted.tokens).toContain(TOKEN_ORG);
    expect(extracted.tokens).toContain(TOKEN_SECOND);
    expect(extracted.tokens).toContain(utf16Token);
    expect(extracted.enterpriseTeamHints.get("E088HBMUEB0")).toEqual(
      expect.arrayContaining(["T088HINT", "T_UTF16"]),
    );
  });

  it("syncs Enterprise Grid org and second workspace from Snappy LevelDB and passes team_id on reads and sends", async () => {
    const dir = makeTempDir("airdust-slack-grid-");
    const slackRoot = createMultiWorkspaceSlackRoot(dir);
    const seenConversationTeamIds: Array<string> = [];
    const seenHistoryTeamIds: Array<string> = [];
    const seenPostBodies: Array<string> = [];
    const mockFetch = createEnterpriseGridMockFetch({
      seenConversationTeamIds,
      seenHistoryTeamIds,
      seenPostBodies,
    });

    const unlocked = await unlockSlackSession({
      slackRoot,
      readSafeStoragePassword: () => Promise.resolve(Buffer.from("slack-pw", "utf8")),
      apiDeps: { fetchImpl: mockFetch },
    });
    expect(unlocked.ok).toBe(true);
    expect(unlocked.workspaces.map((w) => w.accountId).sort()).toEqual([
      "slack:E088HBMUEB0:U07HFD6PG3C",
      "slack:T900:U900",
    ]);

    const store = new StoreDb({
      dbPath: NodePath.join(dir, "store.sqlite"),
      allowSend: true,
      allowWriteback: false,
    });
    try {
      const synced = await syncLiveSlackAsync(store, { fetchImpl: mockFetch });
      expect(synced.errors).toBeUndefined();
      expect(synced.workspacesSynced).toBe(2);
      expect(synced.channelsSynced).toBe(3);
      expect(synced.messagesSynced).toBe(6);
      expect(seenConversationTeamIds).toEqual(
        expect.arrayContaining(["T088HINT", "T088ENG", "T088OPS"]),
      );
      expect(seenHistoryTeamIds).toContain("T088ENG");

      const containers = sqlAll<{ readonly id: string; readonly meta_json: string }>(
        store.db,
        `SELECT id, meta_json FROM containers ORDER BY id`,
      );
      expect(containers.map((c) => c.id)).toEqual([
        "slack:E088HBMUEB0:U07HFD6PG3C:C_ENG",
        "slack:E088HBMUEB0:U07HFD6PG3C:C_SHARED",
        "slack:T900:U900:C_VIRT",
      ]);

      stageChatMessage(store, {
        channelId: "slack:E088HBMUEB0:U07HFD6PG3C:C_ENG",
        body: "Hello Grid",
      });
      const dispatched = await dispatchPendingOutbox(store, {
        mode: "live",
        dataDir: dir,
        runner: NOOP_RUNNER,
        undoGraceMs: 0,
        chatSender: (row) => sendSlackOutboxRow(store, row, { fetchImpl: mockFetch }),
      });
      expect(dispatched.confirmed).toBe(1);
      expect(seenPostBodies[0]).toContain("team_id=T088ENG");
      expect(seenPostBodies[0]).toContain("channel=C_ENG");
    } finally {
      store.close();
    }
  });

  it("falls back to client.userBoot when auth.teams.list is unavailable on Enterprise Grid", async () => {
    const dir = makeTempDir("airdust-slack-boot-");
    const slackRoot = NodePath.join(dir, "Slack");
    const leveldbDir = NodePath.join(slackRoot, "Local Storage", "leveldb");
    NodeFS.mkdirSync(leveldbDir, { recursive: true });
    createSlackCookiesDb(NodePath.join(slackRoot, "Cookies"), D_COOKIE, "slack-pw");
    NodeFS.writeFileSync(NodePath.join(leveldbDir, "000001.ldb"), TOKEN_ORG);

    const mockFetch: typeof fetch = (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth.test")) {
        return jsonResponse({
          ok: true,
          team_id: "E088HBMUEB0",
          team: "Cohere Health",
          user_id: "U07HFD6PG3C",
          user: "dirk.beukes",
        });
      }
      if (url.endsWith("/auth.teams.list")) {
        return jsonResponse({ ok: false, error: "not_allowed_token_type" });
      }
      if (url.endsWith("/client.userBoot")) {
        return jsonResponse({
          ok: true,
          team: { id: "T088BOOT", name: "Cohere Boot" },
          users: [{ id: "U_ALICE", profile: { display_name: "Alice" } }],
          channels: [{ id: "C_BOOT", name: "announcements", num_members: 10 }],
          ims: [{ id: "D_ALICE", user: "U_ALICE" }],
          mpims: [{ id: "G_GROUP", name: "mpdm-a-b-c" }],
        });
      }
      if (url.endsWith("/conversations.history")) {
        return jsonResponse({
          ok: true,
          messages: [{ ts: "1734422400.000100", user: "U_ALICE", text: "Boot msg" }],
        });
      }
      return jsonResponse({ ok: false, error: "unexpected" }, 404);
    };

    const store = new StoreDb({
      dbPath: NodePath.join(dir, "store.sqlite"),
      allowSend: false,
      allowWriteback: false,
    });
    try {
      const result = await unlockAndSyncSlack(store, {
        sessionDeps: {
          slackRoot,
          readSafeStoragePassword: () => Promise.resolve(Buffer.from("slack-pw", "utf8")),
          apiDeps: { fetchImpl: mockFetch },
        },
        apiDeps: { fetchImpl: mockFetch },
      });
      expect(result.ok).toBe(true);
      expect(result.channelsSynced).toBe(3);
      const dm = sqlGet<{ readonly name: string; readonly kind: string }>(
        store.db,
        `SELECT name, kind FROM containers WHERE external_id = 'D_ALICE'`,
      );
      expect(dm).toEqual({ name: "Alice", kind: "dm" });
    } finally {
      store.close();
    }
  });

  it("falls back to client.counts with conversations.info enrichment and surfaces errors when all endpoints fail", async () => {
    const dir = makeTempDir("airdust-slack-counts-");
    const slackRoot = NodePath.join(dir, "Slack");
    const leveldbDir = NodePath.join(slackRoot, "Local Storage", "leveldb");
    NodeFS.mkdirSync(leveldbDir, { recursive: true });
    createSlackCookiesDb(NodePath.join(slackRoot, "Cookies"), D_COOKIE, "slack-pw");
    NodeFS.writeFileSync(NodePath.join(leveldbDir, "000001.ldb"), TOKEN_ORG);

    let failCounts = false;
    const mockFetch: typeof fetch = (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth.test")) {
        return jsonResponse({
          ok: true,
          team_id: "E088HBMUEB0",
          team: "Cohere Health",
          user_id: "U07HFD6PG3C",
          user: "dirk.beukes",
        });
      }
      if (url.endsWith("/auth.teams.list") || url.endsWith("/client.userBoot")) {
        return jsonResponse({ ok: false, error: "not_allowed_token_type" });
      }
      if (url.endsWith("/client.counts")) {
        return failCounts
          ? jsonResponse({ ok: false, error: "enterprise_is_restricted" })
          : jsonResponse({ ok: true, channels: [{ id: "C_COUNT" }], ims: [], mpims: [] });
      }
      if (url.endsWith("/conversations.info")) {
        return jsonResponse({
          ok: true,
          channel: { id: "C_COUNT", name: "incidents", num_members: 9 },
        });
      }
      if (url.endsWith("/conversations.history")) {
        return jsonResponse({ ok: true, messages: [] });
      }
      return jsonResponse({ ok: false, error: "unexpected" }, 404);
    };

    const store = new StoreDb({
      dbPath: NodePath.join(dir, "store.sqlite"),
      allowSend: false,
      allowWriteback: false,
    });
    try {
      const okRes = await unlockAndSyncSlack(store, {
        sessionDeps: {
          slackRoot,
          readSafeStoragePassword: () => Promise.resolve(Buffer.from("slack-pw", "utf8")),
          apiDeps: { fetchImpl: mockFetch },
        },
        apiDeps: { fetchImpl: mockFetch },
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.channelsSynced).toBe(1);
      const chan = sqlGet<{ readonly name: string }>(
        store.db,
        `SELECT name FROM containers WHERE external_id = 'C_COUNT'`,
      );
      expect(chan?.name).toBe("incidents");

      failCounts = true;
      const failRes = await unlockAndSyncSlack(store, {
        sessionDeps: {
          slackRoot,
          readSafeStoragePassword: () => Promise.resolve(Buffer.from("slack-pw", "utf8")),
          apiDeps: { fetchImpl: mockFetch },
        },
        apiDeps: { fetchImpl: mockFetch },
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.error).toContain("Cohere Health");
      expect(failRes.error).toContain("enterprise_is_restricted");
    } finally {
      store.close();
    }
  });
});
