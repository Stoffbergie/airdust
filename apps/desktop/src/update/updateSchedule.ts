// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import {
  checkOurApp,
  isPartlyDownloaded,
  removeStagedUpdate,
  stagedAppPath,
  stageRelease,
} from "./stagedUpdate.ts";
import { findNewestRelease, isNewerThanThisApp, readRelease, type Release } from "./updateFeed.ts";
import { canReplaceApp } from "./updateRestart.ts";

const LOOK_EVERY_MS = 60 * 60 * 1000;
const CHECK_EVERY_MS = 24 * LOOK_EVERY_MS;
/** Airdust can end with its window, so some people open it many times a day. */
const CHECK_AGAIN_AT_START_MS = LOOK_EVERY_MS;
/** Opening the window comes first. */
const FIRST_CHECK_AFTER_MS = 10_000;

/** What is known about a newer version. It is ready once a restart is all it takes. */
export interface UpdateState {
  readonly version: string;
  readonly isReady: boolean;
}

let state: UpdateState | undefined;
/** The newest release that is being made ready. A newer one can take its place meanwhile. */
let wanted: Release | undefined;
let isStaging = false;

function setState(next: UpdateState | undefined): void {
  state = next;
  for (const window of Electron.BrowserWindow.getAllWindows()) {
    window.webContents.send("airdust:update-changed", next);
  }
}

export function currentUpdate(): UpdateState | undefined {
  return state;
}

/** The app ends with its window, so when it last looked and what it found have to outlive it. */
function lastCheckPath(): string {
  return NodePath.join(Electron.app.getPath("userData"), "update-check.json");
}

/** Counts from the moment it asks, so a server that does not answer is not asked more often. */
function startLastCheck(): void {
  NodeFS.writeFileSync(lastCheckPath(), JSON.stringify(readLastFound() ?? null), { mode: 0o600 });
}

function keepLastCheck(found: Release | null): void {
  NodeFS.writeFileSync(lastCheckPath(), JSON.stringify(found), { mode: 0o600 });
}

function wasCheckedWithin(ms: number): boolean {
  try {
    return Date.now() - NodeFS.statSync(lastCheckPath()).mtimeMs < ms;
  } catch {
    return false;
  }
}

function readLastFound(): Release | undefined {
  try {
    const release = readRelease(JSON.parse(NodeFS.readFileSync(lastCheckPath(), "utf8")));
    return isNewerThanThisApp(release) ? release : undefined;
  } catch {
    return undefined;
  }
}

/** An update that turned out not to be ours is not downloaded again before the next check. */
async function getWantedReady(): Promise<void> {
  while (wanted !== undefined) {
    const release = wanted;
    try {
      await stageRelease(release);
    } catch (error) {
      process.stderr.write(`the update could not be made ready: ${String(error)}\n`);
      if (wanted !== release) continue;
      if (!isPartlyDownloaded(release.version)) keepLastCheck(null);
      wanted = undefined;
      setState(undefined);
      return;
    }
    if (wanted !== release) continue;
    wanted = undefined;
    setState({ version: release.version, isReady: true });
  }
}

function startGettingReady(release: Release): void {
  if (state?.version === release.version || !canReplaceApp()) return;
  wanted = release;
  setState({ version: release.version, isReady: false });
  if (isStaging) return;
  isStaging = true;
  void getWantedReady().finally(() => (isStaging = false));
}

/** Checks the update that waits once more. One that is no longer whole is prepared again later. */
export async function checkReadyUpdate(): Promise<boolean> {
  const update = state;
  if (update?.isReady !== true) return false;
  try {
    await checkOurApp(stagedAppPath(update.version), update.version);
    return true;
  } catch (error) {
    process.stderr.write(`the update is no longer whole: ${String(error)}\n`);
    await removeStagedUpdate(update.version);
    setState(undefined);
    return false;
  }
}

/** Looks for a newer version, and downloads it when this copy can be replaced. */
export async function checkForUpdate(): Promise<UpdateState | undefined> {
  startLastCheck();
  const release = await findNewestRelease();
  const isNewer = isNewerThanThisApp(release);
  keepLastCheck(isNewer ? release : null);
  if (!isNewer) return state;
  startGettingReady(release);
  return state ?? { version: release.version, isReady: false };
}

async function look(checkAgainAfterMs: number): Promise<void> {
  if (!wasCheckedWithin(checkAgainAfterMs)) await checkForUpdate().catch(() => undefined);
  const found = readLastFound();
  if (found !== undefined) startGettingReady(found);
}

/** Looks when the app starts and once a day while it runs, also while its window is closed. */
export function followUpdates(): void {
  if (!canReplaceApp()) return;
  setTimeout(() => void look(CHECK_AGAIN_AT_START_MS), FIRST_CHECK_AFTER_MS);
  setInterval(() => void look(CHECK_EVERY_MS), LOOK_EVERY_MS);
}
