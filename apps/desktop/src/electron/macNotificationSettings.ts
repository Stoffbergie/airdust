// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off -- Reads macOS Notification Center plist via plutil without modifying system preferences.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { DesktopNotificationAllowance } from "@teamdust/contracts";

const SETTINGS_FILES = [
  "Library/Group Containers/group.com.apple.usernoted/Library/Preferences/group.com.apple.usernoted.plist",
  "Library/Preferences/com.apple.ncprefs.plist",
] as const;
const TEAMS_BUNDLE_ID = "com.microsoft.teams2";
const DEFAULT_APP_BUNDLE_ID = "dev.stoff.teamdust";
const ALLOW_NOTIFICATIONS_FLAG = 1 << 25;
const NEVER_REQUESTED = 0;
const MAX_PLIST_BYTES = 8 * 1024 * 1024;
const PLUTIL_TIMEOUT_MS = 3_000;
const BUNDLE_ID_PATTERN = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/;

interface CachedEntries {
  readonly path: string;
  readonly mtimeMs: number;
  readonly entries: ReadonlyMap<string, DesktopNotificationAllowance>;
}

let cachedEntries: CachedEntries | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function allowanceOf(entry: Record<string, unknown>): DesktopNotificationAllowance {
  const flags = typeof entry.flags === "number" ? entry.flags : 0;
  if ((flags & ALLOW_NOTIFICATIONS_FLAG) !== 0) return "allowed";
  if (entry.auth === NEVER_REQUESTED) return "notAsked";
  return "denied";
}

function parseEntries(rawJson: string): ReadonlyMap<string, DesktopNotificationAllowance> | null {
  let root: unknown;
  try {
    root = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!isRecord(root) || !Array.isArray(root.apps)) return null;
  const entries = new Map<string, DesktopNotificationAllowance>();
  for (const entry of root.apps) {
    if (!isRecord(entry) || typeof entry["bundle-id"] !== "string") continue;
    entries.set(entry["bundle-id"], allowanceOf(entry));
  }
  return entries;
}

function convertPlistToJson(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "plutil",
      ["-convert", "json", "-o", "-", filePath],
      { encoding: "utf8", timeout: PLUTIL_TIMEOUT_MS, maxBuffer: MAX_PLIST_BYTES },
      (error, stdout) => {
        if (error !== null || stdout.length === 0) {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

async function readPlistEntries(
  filePath: string,
): Promise<ReadonlyMap<string, DesktopNotificationAllowance> | null> {
  let stats: NodeFS.Stats;
  try {
    stats = NodeFS.statSync(filePath);
  } catch {
    return null;
  }
  if (!stats.isFile() || stats.size > MAX_PLIST_BYTES) return null;
  if (
    cachedEntries !== null &&
    cachedEntries.path === filePath &&
    cachedEntries.mtimeMs === stats.mtimeMs
  ) {
    return cachedEntries.entries;
  }
  const rawJson = await convertPlistToJson(filePath);
  if (rawJson === null) return null;
  const entries = parseEntries(rawJson);
  if (entries === null) return null;
  cachedEntries = { path: filePath, mtimeMs: stats.mtimeMs, entries };
  return entries;
}

/** Reads the running app's bundle identifier from Info.plist on macOS. */
export function readOwnBundleId(): string {
  const infoPath = NodePath.join(NodePath.dirname(process.execPath), "..", "Info.plist");
  try {
    return (
      BUNDLE_ID_PATTERN.exec(NodeFS.readFileSync(infoPath, "utf8"))?.[1] ?? DEFAULT_APP_BUNDLE_ID
    );
  } catch {
    return DEFAULT_APP_BUNDLE_ID;
  }
}

/** Reads Notification Center allowances for Teamdust and Microsoft Teams 2 on macOS. */
export async function readMacNotificationAllowances(): Promise<{
  readonly app: DesktopNotificationAllowance;
  readonly teams: DesktopNotificationAllowance;
}> {
  if (process.platform !== "darwin") {
    return { app: "allowed", teams: "unknown" };
  }
  const home = NodeOS.homedir();
  let entries: ReadonlyMap<string, DesktopNotificationAllowance> | null = null;
  for (const relativePath of SETTINGS_FILES) {
    entries = await readPlistEntries(NodePath.join(home, relativePath));
    if (entries !== null) break;
  }
  if (entries === null) {
    return { app: "unknown", teams: "unknown" };
  }
  const appBundleId = readOwnBundleId();
  return {
    app: entries.get(appBundleId) ?? "notAsked",
    teams: entries.get(TEAMS_BUNDLE_ID) ?? "notAsked",
  };
}
