// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  type ChromiumCookieKeys,
  decryptChromiumCookieValue,
} from "../../../mac/chromiumCookies.ts";

/** Which Slack Desktop build is installed. */
export type SlackInstallFlavor = "dmg" | "app-store";

const SLACK_PATHS: ReadonlyArray<{ readonly flavor: SlackInstallFlavor; readonly root: string }> = [
  {
    flavor: "dmg",
    root: NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Slack"),
  },
  {
    flavor: "app-store",
    root: NodePath.join(
      NodeOS.homedir(),
      "Library",
      "Containers",
      "com.tinyspeck.slackmacgap",
      "Data",
      "Library",
      "Application Support",
      "Slack",
    ),
  },
];

const XOXD_RE = /xoxd-[A-Za-z0-9%+/=_-]+/;

/** Finds the Slack Desktop profile folder. */
export function resolveSlackInstall(
  slackRoot?: string,
): { readonly flavor: SlackInstallFlavor; readonly root: string } | undefined {
  if (slackRoot !== undefined) {
    return NodeFS.existsSync(slackRoot) ? { flavor: "dmg", root: slackRoot } : undefined;
  }
  return SLACK_PATHS.find((c) => NodeFS.existsSync(c.root));
}

/** Checks whether a macOS Slack Desktop profile exists on disk without reading the Keychain. */
export function detectSlackInstallFlavor(slackRoot?: string): SlackInstallFlavor | undefined {
  return resolveSlackInstall(slackRoot)?.flavor;
}

function copySidecarIfPresent(src: string, dst: string): void {
  if (NodeFS.existsSync(src)) NodeFS.copyFileSync(src, dst);
}

function querySlackCookieValues(dbPath: string, readOnly: boolean): ReadonlyArray<Uint8Array> {
  const db = new DatabaseSync(dbPath, { ...(readOnly ? { readOnly: true } : {}), timeout: 4_000 });
  try {
    const rows = db
      .prepare(
        `SELECT encrypted_value FROM cookies
         WHERE host_key LIKE '%slack.com%' AND name = 'd'
         ORDER BY expires_utc DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    const out: Array<Uint8Array> = [];
    for (const r of rows) {
      if (r["encrypted_value"] instanceof Uint8Array) {
        out.push(new Uint8Array(r["encrypted_value"]));
      }
    }
    return out;
  } finally {
    db.close();
  }
}

function readSlackEncryptedDCookies(cookiesPath: string): ReadonlyArray<Uint8Array> {
  try {
    return querySlackCookieValues(cookiesPath, true);
  } catch {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-slack-cookies-"));
    try {
      NodeFS.chmodSync(tmpDir, 0o700);
      const snap = NodePath.join(tmpDir, "Cookies");
      NodeFS.copyFileSync(cookiesPath, snap);
      copySidecarIfPresent(`${cookiesPath}-wal`, `${snap}-wal`);
      copySidecarIfPresent(`${cookiesPath}-journal`, `${snap}-journal`);
      return querySlackCookieValues(snap, false);
    } catch {
      return [];
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

function resolveSlackCookiePaths(installRoot: string): ReadonlyArray<string> {
  return [
    NodePath.join(installRoot, "Network", "Cookies"),
    NodePath.join(installRoot, "Cookies"),
  ].filter((p) => NodeFS.existsSync(p));
}

/** Lists the locked session cookies Slack stores, which are none once nobody is signed in. */
export function listLockedSlackDCookies(installRoot: string): ReadonlyArray<Uint8Array> {
  return resolveSlackCookiePaths(installRoot).flatMap(readSlackEncryptedDCookies);
}

/** Decrypts the Slack session cookies of a desktop profile in memory. */
export function extractSlackDCookies(
  installRoot: string,
  cookieKeys: ChromiumCookieKeys,
): ReadonlyArray<string> {
  const cookies = new Set<string>();
  for (const cookiesPath of resolveSlackCookiePaths(installRoot)) {
    for (const enc of readSlackEncryptedDCookies(cookiesPath)) {
      try {
        const plain = decryptChromiumCookieValue(Buffer.from(enc), cookieKeys);
        const match = XOXD_RE.exec(plain);
        if (match?.[0] !== undefined) cookies.add(match[0]);
      } catch {
        continue;
      }
    }
  }
  return [...cookies];
}

/** Lists the folders Slack Desktop writes its sign-ins to. */
export function listSlackSignInFolders(): ReadonlyArray<string> {
  const installRoot = resolveSlackInstall()?.root;
  if (installRoot === undefined) return SLACK_PATHS.map(({ root }) => root);
  return [
    NodePath.join(installRoot, "Network"),
    installRoot,
    NodePath.join(installRoot, "Local Storage", "leveldb"),
  ];
}

function readModifiedTag(filePath: string): string {
  try {
    const stat = NodeFS.statSync(filePath);
    return `${String(stat.mtimeMs)}:${String(stat.size)}`;
  } catch {
    return "missing";
  }
}

/** Changes whenever Slack Desktop writes to the files that hold its sign-ins. */
export function readSlackProfileTag(installRoot: string): string {
  const leveldbPath = NodePath.join(installRoot, "Local Storage", "leveldb");
  const leveldbFiles = NodeFS.existsSync(leveldbPath) ? NodeFS.readdirSync(leveldbPath) : [];
  return [
    ...resolveSlackCookiePaths(installRoot).flatMap((path) => [
      path,
      `${path}-wal`,
      `${path}-journal`,
    ]),
    ...leveldbFiles.map((name) => NodePath.join(leveldbPath, name)),
  ]
    .map(readModifiedTag)
    .join("|");
}
