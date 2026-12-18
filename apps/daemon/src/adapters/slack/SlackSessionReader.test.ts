// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { deriveChromiumAesKey } from "../teams/tokenCrypto.ts";
import {
  detectSlackInstallFlavor,
  lockSlackSession,
  unlockSlackSession,
} from "./slackSessionReader.ts";

const TEMP_DIRS: Array<string> = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

function encryptV10(plain: string, password: string): Uint8Array {
  const key = deriveChromiumAesKey(Buffer.from(password, "utf8"));
  const iv = Buffer.alloc(16, 0x20);
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", key, iv);
  return new Uint8Array(
    Buffer.concat([Buffer.from("v10"), cipher.update(plain, "utf8"), cipher.final()]),
  );
}

function createSlackProfile(slackRoot: string, password: string): void {
  const leveldbDir = NodePath.join(slackRoot, "Local Storage", "leveldb");
  NodeFS.mkdirSync(leveldbDir, { recursive: true });
  const db = new DatabaseSync(NodePath.join(slackRoot, "Cookies"));
  try {
    db.exec(
      `CREATE TABLE cookies (host_key TEXT NOT NULL, name TEXT NOT NULL, encrypted_value BLOB NOT NULL, expires_utc INTEGER NOT NULL)`,
    );
    db.prepare(
      `INSERT INTO cookies(host_key, name, encrypted_value, expires_utc) VALUES (?, ?, ?, ?)`,
    ).run(".slack.com", "d", encryptV10("prefix32bytesxoxd-cookie-val", password), 1);
  } finally {
    db.close();
  }
  NodeFS.writeFileSync(
    NodePath.join(leveldbDir, "000001.ldb"),
    `"xoxc-111-222-333-aabbccddeeff0011"`,
  );
}

function makeExecError(code: number, message: string): NodeChildProcess.ExecFileException {
  const err = new Error(message) as NodeChildProcess.ExecFileException;
  err.code = code;
  return err;
}

const AUTH_TEST_FETCH: typeof fetch = () =>
  Promise.resolve(
    new Response(
      JSON.stringify({ ok: true, team_id: "T1", team: "Acme", user_id: "U1", user: "dirk" }),
      { status: 200 },
    ),
  );

function extractAccountArg(args: ReadonlyArray<string>): string {
  const idx = args.indexOf("-a");
  return idx >= 0 ? (args[idx + 1] ?? "") : "";
}

afterEach(() => {
  lockSlackSession();
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir !== undefined) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Slack Desktop Keychain lookup", () => {
  it("detects app-store vs dmg flavor from profile paths", () => {
    const base = makeTempDir("airdust-slack-flavor-");
    const appStoreRoot = NodePath.join(
      base,
      "Library",
      "Containers",
      "com.tinyspeck.slackmacgap",
      "Data",
      "Library",
      "Application Support",
      "Slack",
    );
    const dmgRoot = NodePath.join(base, "Library", "Application Support", "Slack");
    NodeFS.mkdirSync(appStoreRoot, { recursive: true });
    NodeFS.mkdirSync(dmgRoot, { recursive: true });

    expect(detectSlackInstallFlavor(appStoreRoot)).toBe("app-store");
    expect(detectSlackInstallFlavor(dmgRoot)).toBe("dmg");
    expect(detectSlackInstallFlavor(NodePath.join(base, "missing"))).toBeUndefined();
  });

  it("prefers Slack App Store Key for Mac App Store installs and unlocks on first lookup", async () => {
    const base = makeTempDir("airdust-slack-mas-");
    const slackRoot = NodePath.join(
      base,
      "Containers",
      "com.tinyspeck.slackmacgap",
      "Data",
      "Library",
      "Application Support",
      "Slack",
    );
    createSlackProfile(slackRoot, "mas-secret");

    const calls: Array<ReadonlyArray<string>> = [];
    const unlocked = await unlockSlackSession({
      slackRoot,
      apiDeps: { fetchImpl: AUTH_TEST_FETCH },
      execSecurity: (args) => {
        calls.push(args);
        return Promise.resolve({ error: null, stdout: "mas-secret\n", stderr: "" });
      },
    });

    expect(unlocked.ok).toBe(true);
    expect(unlocked.workspaces).toHaveLength(1);
    expect(calls).toEqual([
      ["find-generic-password", "-w", "-s", "Slack Safe Storage", "-a", "Slack App Store Key"],
    ]);
  });

  it("falls back across candidate accounts for app-store installs only on not-found errors", async () => {
    const base = makeTempDir("airdust-slack-mas-fallback-");
    const slackRoot = NodePath.join(base, "com.tinyspeck.slackmacgap", "Slack");
    createSlackProfile(slackRoot, "key-secret");

    const accountsTried: Array<string> = [];
    const unlocked = await unlockSlackSession({
      slackRoot,
      apiDeps: { fetchImpl: AUTH_TEST_FETCH },
      execSecurity: (args) => {
        const account = extractAccountArg(args);
        accountsTried.push(account);
        if (account === "Slack App Store Key") {
          return Promise.resolve({
            error: makeExecError(44, "not found"),
            stdout: "",
            stderr: "",
          });
        }
        if (account === "Slack") {
          return Promise.resolve({
            error: makeExecError(1, "failed"),
            stdout: "",
            stderr:
              "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.",
          });
        }
        return Promise.resolve({ error: null, stdout: "key-secret\n", stderr: "" });
      },
    });

    expect(unlocked.ok).toBe(true);
    expect(accountsTried).toEqual(["Slack App Store Key", "Slack", "Slack Key"]);
  });

  it("tries Slack, Slack Key, then Slack App Store Key for direct DMG installs", async () => {
    const base = makeTempDir("airdust-slack-dmg-fallback-");
    const slackRoot = NodePath.join(base, "Slack");
    createSlackProfile(slackRoot, "dmg-fallback-secret");

    const accountsTried: Array<string> = [];
    const unlocked = await unlockSlackSession({
      slackRoot,
      apiDeps: { fetchImpl: AUTH_TEST_FETCH },
      execSecurity: (args) => {
        const account = extractAccountArg(args);
        accountsTried.push(account);
        if (account !== "Slack App Store Key") {
          return Promise.resolve({
            error: makeExecError(44, "not found"),
            stdout: "",
            stderr: "The specified item could not be found in the keychain.",
          });
        }
        return Promise.resolve({ error: null, stdout: "dmg-fallback-secret\n", stderr: "" });
      },
    });

    expect(unlocked.ok).toBe(true);
    expect(accountsTried).toEqual(["Slack", "Slack Key", "Slack App Store Key"]);
  });

  it("stops immediately on permission denial without prompting remaining candidate accounts", async () => {
    const base = makeTempDir("airdust-slack-denied-");
    const slackRoot = NodePath.join(base, "com.tinyspeck.slackmacgap", "Slack");
    NodeFS.mkdirSync(slackRoot, { recursive: true });

    const accountsTried: Array<string> = [];
    const unlocked = await unlockSlackSession({
      slackRoot,
      execSecurity: (args) => {
        accountsTried.push(extractAccountArg(args));
        return Promise.resolve({
          error: makeExecError(128, "User canceled"),
          stdout: "",
          stderr: "security: SecKeychainItemCopyContent: User canceled the operation.",
        });
      },
    });

    expect(unlocked.ok).toBe(false);
    expect(unlocked.error).toContain("Keychain access was not granted");
    expect(accountsTried).toEqual(["Slack App Store Key"]);
  });

  it("stops on permission denial during fallback and reports not-found when every candidate is absent", async () => {
    const base = makeTempDir("airdust-slack-notfound-");
    const slackRoot = NodePath.join(base, "com.tinyspeck.slackmacgap", "Slack");
    NodeFS.mkdirSync(slackRoot, { recursive: true });

    const deniedAfterFallback: Array<string> = [];
    const deniedResult = await unlockSlackSession({
      slackRoot,
      execSecurity: (args) => {
        const account = extractAccountArg(args);
        deniedAfterFallback.push(account);
        if (account === "Slack App Store Key") {
          return Promise.resolve({ error: makeExecError(44, "not found"), stdout: "", stderr: "" });
        }
        return Promise.resolve({
          error: makeExecError(128, "denied"),
          stdout: "",
          stderr: "User interaction is not allowed.",
        });
      },
    });
    expect(deniedResult.ok).toBe(false);
    expect(deniedResult.error).toContain("Keychain access was not granted");
    expect(deniedAfterFallback).toEqual(["Slack App Store Key", "Slack"]);

    const notFoundTried: Array<string> = [];
    const notFoundResult = await unlockSlackSession({
      slackRoot,
      execSecurity: (args) => {
        notFoundTried.push(extractAccountArg(args));
        return Promise.resolve({
          error: makeExecError(44, "not found"),
          stdout: "",
          stderr: "The specified item could not be found in the keychain.",
        });
      },
    });
    expect(notFoundResult.ok).toBe(false);
    expect(notFoundResult.error).toContain("was not found in macOS Keychain");
    expect(notFoundTried).toEqual(["Slack App Store Key", "Slack", "Slack Key"]);
  });
});
