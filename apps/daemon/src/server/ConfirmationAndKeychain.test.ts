// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { defaultDataDir } from "@airdust/shared/dataDir";

import {
  loadMacKey,
  type MacKeychainAdapter,
  resolveKeychainAccountName,
} from "../store/connectionMac.ts";
import { ConfirmationGate } from "./confirmationGate.ts";
import { DaemonServer } from "./DaemonServer.ts";

const TEST_MAC_SECRET = "9".repeat(64);
const tempDirs: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sendJsonHttp(options: {
  readonly port: number;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(options.body);
    const req = NodeHttp.request(
      {
        host: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(payload)),
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Array<Buffer> = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            json: JSON.parse(text) as Record<string, unknown>,
          });
        });
      },
    );
    req.on("error", reject);
    req.write(payload);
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

describe("Daemon-enforced host confirmation boundary", () => {
  it("blocks unconfirmed privilege widening on /api/rpc, rejects ui.token on /api/confirm/*, and enforces single-use params binding", async () => {
    const dir = makeTempDir("airdust-confirm-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "live",
      macSecret: TEST_MAC_SECRET,
      port: 0,
      syncIntervalMs: 0,
      requireHostConfirmation: true,
    });
    const addr = await server.start();
    try {
      const unconfirmedConnect = await sendJsonHttp({
        port: addr.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr.uiToken },
        body: { method: "agents.connect", params: { clientLabel: "Claude", accountIds: [] } },
      });
      expect(unconfirmedConnect.status).toBe(403);
      expect(unconfirmedConnect.json["code"]).toBe("CONFIRMATION_REQUIRED");

      const uiTokenOnConfirm = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/prepare",
        headers: { "x-airdust-confirm-token": addr.uiToken },
        body: { method: "agents.connect", params: { clientLabel: "Claude", accountIds: [] } },
      });
      expect(uiTokenOnConfirm.status).toBe(401);

      const prep = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/prepare",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: {
          method: "agents.connect",
          params: { accountIds: [], clientLabel: 'Claude"\u202eSpoof' },
        },
      });
      expect(prep.status).toBe(200);
      expect(String(prep.json["reason"])).not.toContain('"');
      expect(String(prep.json["reason"])).not.toContain("\u202e");
      const confirmId = String(prep.json["confirmId"]);

      const tampered = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/complete",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: {
          confirmId,
          method: "agents.connect",
          params: { clientLabel: "Attacker", accountIds: [] },
        },
      });
      expect(tampered.status).toBe(403);

      const prep2 = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/prepare",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: { method: "agents.connect", params: { accountIds: [], clientLabel: "Claude" } },
      });
      const confirmId2 = String(prep2.json["confirmId"]);

      const ok = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/complete",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: {
          confirmId: confirmId2,
          method: "agents.connect",
          params: { clientLabel: "Claude", accountIds: [] },
        },
      });
      expect(ok.status).toBe(200);
      const minted = ok.json["result"] as { readonly agentId: string; readonly token: string };
      expect(minted.token.startsWith("ad_")).toBe(true);

      const replay = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/complete",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: {
          confirmId: confirmId2,
          method: "agents.connect",
          params: { clientLabel: "Claude", accountIds: [] },
        },
      });
      expect(replay.status).toBe(403);

      const revokeInstant = await sendJsonHttp({
        port: addr.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr.uiToken },
        body: { method: "agents.setRevoked", params: { agentId: minted.agentId, revoked: true } },
      });
      expect(revokeInstant.status).toBe(200);

      const restoreBlocked = await sendJsonHttp({
        port: addr.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr.uiToken },
        body: { method: "agents.setRevoked", params: { agentId: minted.agentId, revoked: false } },
      });
      expect(restoreBlocked.status).toBe(403);
    } finally {
      await server.stop();
    }
  });

  it("blocks TOCTOU account-state mutation between prepare and complete", async () => {
    const dir = makeTempDir("airdust-toctou-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "local-fixtures",
      port: 0,
      syncIntervalMs: 0,
      requireHostConfirmation: true,
    });
    const addr = await server.start();
    try {
      const disableWork = await sendJsonHttp({
        port: addr.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr.uiToken },
        body: {
          method: "accounts.update",
          params: { accountId: "mail:dirk@tidewell.co", enabled: false },
        },
      });
      expect(disableWork.status).toBe(200);

      const prep = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/prepare",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: {
          method: "agents.connect",
          params: { clientLabel: "Claude", accountIds: ["mail:dirk@tidewell.co"] },
        },
      });
      expect(prep.status).toBe(200);
      expect(String(prep.json["reason"])).toContain("with no account access");

      const reenableWork = await sendJsonHttp({
        port: addr.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr.uiToken },
        body: {
          method: "accounts.update",
          params: { accountId: "mail:dirk@tidewell.co", enabled: true },
        },
      });
      expect(reenableWork.status).toBe(200);

      const staleComplete = await sendJsonHttp({
        port: addr.port,
        path: "/api/confirm/complete",
        headers: { "x-airdust-confirm-token": addr.confirmToken },
        body: {
          confirmId: prep.json["confirmId"],
          method: "agents.connect",
          params: { clientLabel: "Claude", accountIds: ["mail:dirk@tidewell.co"] },
        },
      });
      expect(staleComplete.status).toBe(403);
    } finally {
      await server.stop();
    }
  });

  it("gates enabling safety flags behind confirmation, persists across restart, and clamps fixture mode off", async () => {
    const dir = makeTempDir("airdust-safety-");
    const server1 = new DaemonServer({
      dataDir: dir,
      mode: "live",
      macSecret: TEST_MAC_SECRET,
      port: 0,
      syncIntervalMs: 0,
      requireHostConfirmation: true,
    });
    const addr1 = await server1.start();
    try {
      const blocked = await sendJsonHttp({
        port: addr1.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr1.uiToken },
        body: { method: "system.setSafetyMode", params: { allowMailChanges: true } },
      });
      expect(blocked.status).toBe(403);

      const prep = await sendJsonHttp({
        port: addr1.port,
        path: "/api/confirm/prepare",
        headers: { "x-airdust-confirm-token": addr1.confirmToken },
        body: { method: "system.setSafetyMode", params: { allowMailChanges: true } },
      });
      expect(prep.status).toBe(200);
      const done = await sendJsonHttp({
        port: addr1.port,
        path: "/api/confirm/complete",
        headers: { "x-airdust-confirm-token": addr1.confirmToken },
        body: {
          confirmId: prep.json["confirmId"],
          method: "system.setSafetyMode",
          params: { allowMailChanges: true },
        },
      });
      expect(done.status).toBe(200);
      expect(server1.runtime.store.safety.allowMailChanges).toBe(true);
      expect(server1.runtime.store.allowSend).toBe(false);
    } finally {
      await server1.stop();
    }

    const server2 = new DaemonServer({
      dataDir: dir,
      mode: "live",
      macSecret: TEST_MAC_SECRET,
      port: 0,
      syncIntervalMs: 0,
      requireHostConfirmation: true,
    });
    const addr2 = await server2.start();
    try {
      expect(server2.runtime.store.safety.allowMailChanges).toBe(true);
      const disableInstant = await sendJsonHttp({
        port: addr2.port,
        path: "/api/rpc",
        headers: { "x-airdust-ui-token": addr2.uiToken },
        body: { method: "system.setSafetyMode", params: { allowMailChanges: false } },
      });
      expect(disableInstant.status).toBe(200);
      expect(server2.runtime.store.safety.allowMailChanges).toBe(false);
    } finally {
      await server2.stop();
    }

    const fixServer = new DaemonServer({
      dataDir: makeTempDir("airdust-fix-safety-"),
      mode: "local-fixtures",
      allowSend: true,
      allowWriteback: true,
      port: 0,
      syncIntervalMs: 0,
    });
    expect(fixServer.runtime.store.allowSend).toBe(false);
    expect(fixServer.runtime.store.safety.allowMailChanges).toBe(false);
    await expect(
      fixServer.runtime.dispatchUiRpc("system.setSafetyMode", { allowSend: true }),
    ).rejects.toThrow(/fixture mode/);
    fixServer.runtime.close();
  });

  it("rejects expired confirmation challenges", () => {
    const dir = makeTempDir("airdust-exp-");
    const server = new DaemonServer({
      dataDir: dir,
      mode: "live",
      macSecret: TEST_MAC_SECRET,
      port: 0,
      syncIntervalMs: 0,
    });
    try {
      const gate = new ConfirmationGate();
      const prepared = gate.prepare({
        store: server.runtime.store,
        mode: "live",
        method: "system.setSafetyMode",
        params: { allowSend: true },
        nowMs: 10_000,
      });
      expect(
        gate.consume({
          store: server.runtime.store,
          mode: "live",
          confirmId: prepared.confirmId,
          method: "system.setSafetyMode",
          params: { allowSend: true },
          nowMs: prepared.expiresAt + 1,
        }),
      ).toBe(false);
    } finally {
      server.runtime.close();
    }
  });
});

describe("Keychain MAC key migration lifecycle", () => {
  it("scopes Keychain account by data dir and migrates mac.key with readback verification", () => {
    const defDir = defaultDataDir({ platform: process.platform, homeDir: NodeOS.homedir() });
    expect(resolveKeychainAccountName(defDir)).toBe("airdustd");

    const dir = makeTempDir("airdust-kc-mig-");
    const customAccount = resolveKeychainAccountName(dir);
    expect(customAccount.startsWith("airdustd-")).toBe(true);

    const existingSecret = "a".repeat(64);
    const keyPath = NodePath.join(dir, "mac.key");
    NodeFS.writeFileSync(keyPath, existingSecret, { mode: 0o600 });

    const stored = new Map<string, string>();
    const adapter: MacKeychainAdapter = {
      read: (account) => {
        const val = stored.get(account);
        return val === undefined ? { status: "not_found" } : { status: "found", secret: val };
      },
      write: (account, secret) => {
        stored.set(account, secret);
      },
    };

    const resolved = loadMacKey({
      dataDir: dir,
      mode: "live",
      hasConnections: true,
      keychain: adapter,
    });
    expect(resolved).toEqual({ secret: existingSecret });
    expect(stored.get(customAccount)).toBe(existingSecret);
    expect(NodeFS.existsSync(keyPath)).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(dir, "mac.keychain-migrated"))).toBe(true);

    const legacyDir = makeTempDir("airdust-kc-legacy-");
    NodeFS.writeFileSync(NodePath.join(legacyDir, "store.sqlite"), "");
    const legacyAccount = resolveKeychainAccountName(legacyDir);
    const legacySecret = "7".repeat(64);
    const legacyStore = new Map<string, string>([["airdustd", legacySecret]]);
    const legacyResolved = loadMacKey({
      dataDir: legacyDir,
      mode: "live",
      hasConnections: true,
      keychain: {
        read: (account) => {
          const val = legacyStore.get(account);
          return val === undefined ? { status: "not_found" } : { status: "found", secret: val };
        },
        write: (account, secret) => {
          legacyStore.set(account, secret);
        },
      },
    });
    expect(legacyResolved).toEqual({ secret: legacySecret });
    expect(legacyStore.get(legacyAccount)).toBe(legacySecret);
    expect(NodeFS.existsSync(NodePath.join(legacyDir, "mac.keychain-migrated"))).toBe(true);
  });

  it("fails closed on Keychain lock errors, differing local mac.key conflict, readback mismatch, and post-migration absence", () => {
    const dirLocked = makeTempDir("airdust-kc-lock-");
    NodeFS.writeFileSync(NodePath.join(dirLocked, "mac.key"), "b".repeat(64), { mode: 0o600 });
    expect(
      loadMacKey({
        dataDir: dirLocked,
        mode: "live",
        hasConnections: true,
        keychain: {
          read: () => ({ status: "error", message: "User interaction is not allowed" }),
          write: () => undefined,
        },
      }),
    ).toEqual({ problem: "unreadable" });

    const dirConflict = makeTempDir("airdust-kc-conflict-");
    const conflictKeyPath = NodePath.join(dirConflict, "mac.key");
    NodeFS.writeFileSync(conflictKeyPath, "e".repeat(64), { mode: 0o600 });
    expect(
      loadMacKey({
        dataDir: dirConflict,
        mode: "live",
        hasConnections: true,
        keychain: {
          read: () => ({ status: "found", secret: "f".repeat(64) }),
          write: () => undefined,
        },
      }),
    ).toEqual({ problem: "conflict" });
    expect(NodeFS.existsSync(conflictKeyPath)).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(dirConflict, "mac.keychain-migrated"))).toBe(false);

    const dirMismatch = makeTempDir("airdust-kc-mismatch-");
    const mismatchKeyPath = NodePath.join(dirMismatch, "mac.key");
    NodeFS.writeFileSync(mismatchKeyPath, "c".repeat(64), { mode: 0o600 });
    let readCount = 0;
    expect(
      loadMacKey({
        dataDir: dirMismatch,
        mode: "live",
        hasConnections: true,
        keychain: {
          read: () => {
            readCount += 1;
            return readCount === 1
              ? { status: "not_found" }
              : { status: "found", secret: "d".repeat(64) };
          },
          write: () => undefined,
        },
      }),
    ).toEqual({ problem: "unreadable" });
    expect(NodeFS.existsSync(mismatchKeyPath)).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(dirMismatch, "mac.keychain-migrated"))).toBe(false);

    const dirMissing = makeTempDir("airdust-kc-missing-");
    NodeFS.writeFileSync(NodePath.join(dirMissing, "mac.keychain-migrated"), "1\n", {
      mode: 0o600,
    });
    expect(
      loadMacKey({
        dataDir: dirMissing,
        mode: "live",
        hasConnections: true,
        keychain: {
          read: () => ({ status: "not_found" }),
          write: () => undefined,
        },
      }),
    ).toEqual({ problem: "missing" });

    const fixtureKey = loadMacKey({
      dataDir: dirMissing,
      mode: "local-fixtures",
      hasConnections: true,
      keychain: {
        read: () => {
          throw new Error("Keychain must never be called in local-fixtures mode");
        },
        write: () => {
          throw new Error("Keychain must never be called in local-fixtures mode");
        },
      },
    });
    expect(fixtureKey).toEqual({ secret: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
});
