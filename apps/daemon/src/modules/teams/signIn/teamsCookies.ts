// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { tagLockedValues } from "../../../mac/lockedValues.ts";
import type { ChromiumCookieRow } from "./tokenCrypto.ts";

/** Where Teams 2 keeps its sign-ins. */
export const DEFAULT_TEAMS_COOKIES = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Containers",
  "com.microsoft.teams2",
  "Data",
  "Library",
  "Application Support",
  "Microsoft",
  "MSTeams",
  "EBWebView",
  "WV2Profile_tfw",
  "Cookies",
);

/** Chromium counts microseconds from 1601. A cookie of the running session has no end. */
const SECONDS_FROM_1601_TO_1970 = 11_644_473_600;
const COOKIES_SQL = `SELECT host_key, name, encrypted_value
  FROM cookies
  WHERE ((host_key LIKE '%teams%' OR host_key LIKE '%skype%')
      AND (name = 'authtoken' OR name = 'skypetoken_asm'))
    OR (host_key LIKE '%.sharepoint.com' AND name IN ('FedAuth', 'SPOIDCRL')
      AND (expires_utc = 0
        OR expires_utc > (unixepoch() + ${String(SECONDS_FROM_1601_TO_1970)}) * 1000000))
  ORDER BY expires_utc DESC`;

/** Checks whether a local macOS Teams 2 cookie store exists without triggering a Keychain prompt. */
export function hasTeamsLocalProfile(cookiesPath = DEFAULT_TEAMS_COOKIES): boolean {
  return NodeFS.existsSync(cookiesPath);
}

function queryCookieDb(dbPath: string, readOnly: boolean): ReadonlyArray<ChromiumCookieRow> {
  const db = new DatabaseSync(dbPath, {
    ...(readOnly ? { readOnly: true } : {}),
    timeout: readOnly ? 500 : 4_000,
  });
  try {
    const rows = db.prepare(COOKIES_SQL).all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      host_key: String(row["host_key"] ?? ""),
      name: String(row["name"] ?? ""),
      encrypted_value:
        row["encrypted_value"] instanceof Uint8Array
          ? new Uint8Array(row["encrypted_value"])
          : new Uint8Array(),
    }));
  } finally {
    db.close();
  }
}

function copySidecarIfPresent(src: string, dst: string): void {
  if (NodeFS.existsSync(src)) {
    NodeFS.copyFileSync(src, dst);
  }
}

/** Reads the sign-ins Teams stores, still locked, also while Teams writes to them. */
export function readCookieRowsFromDisk(dbPath: string): ReadonlyArray<ChromiumCookieRow> {
  try {
    return queryCookieDb(dbPath, true);
  } catch {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-teams-cookies-"));
    try {
      NodeFS.chmodSync(tmpDir, 0o700);
      const snap = NodePath.join(tmpDir, "Cookies");
      NodeFS.copyFileSync(dbPath, snap);
      copySidecarIfPresent(`${dbPath}-wal`, `${snap}-wal`);
      copySidecarIfPresent(`${dbPath}-journal`, `${snap}-journal`);
      return queryCookieDb(snap, false);
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

/** Tells the sign-ins Teams stores apart from earlier ones without its key. */
export function readStoredTeamsSignInTag(): string {
  if (!hasTeamsLocalProfile()) return "";
  return tagLockedValues(
    readCookieRowsFromDisk(DEFAULT_TEAMS_COOKIES).map((row) => row.encrypted_value),
  );
}
