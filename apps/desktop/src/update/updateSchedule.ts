// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { isPartlyDownloaded, stageRelease } from "./stagedUpdate.ts";
import { findNewestRelease, isNewerThanThisApp, readRelease, type Release } from "./updateFeed.ts";
import { canReplaceApp } from "./updateRestart.ts";

const LOOK_EVERY_MS = 60 * 60 * 1000;
const CHECK_EVERY_MS = 6 * LOOK_EVERY_MS;
/** Opening the window comes first. */
const FIRST_CHECK_AFTER_MS = 20_000;

/** What is known about a newer version. It is ready once a restart is all it takes. */
export interface UpdateState {
  readonly version: string;
  readonly isReady: boolean;
}

let state: UpdateState | undefined;
let staging: Promise<void> | undefined;

function setState(next: UpdateState): void {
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

function keepLastCheck(found: Release | null): void {
  NodeFS.writeFileSync(lastCheckPath(), JSON.stringify(found), { mode: 0o600 });
}

function isCheckDue(): boolean {
  try {
    return Date.now() - NodeFS.statSync(lastCheckPath()).mtimeMs >= CHECK_EVERY_MS;
  } catch {
    return true;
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
async function getReady(release: Release): Promise<void> {
  try {
    await stageRelease(release);
    setState({ version: release.version, isReady: true });
  } catch (error) {
    if (!isPartlyDownloaded(release.version)) keepLastCheck(null);
    process.stderr.write(`the update could not be made ready: ${String(error)}\n`);
  }
}

function startGettingReady(release: Release): void {
  if (state?.isReady === true || !canReplaceApp()) return;
  setState({ version: release.version, isReady: false });
  staging ??= getReady(release).finally(() => (staging = undefined));
}

/** Looks for a newer version, and downloads it when this copy can be replaced. */
export async function checkForUpdate(): Promise<UpdateState | undefined> {
  const release = await findNewestRelease();
  const isNewer = isNewerThanThisApp(release);
  keepLastCheck(isNewer ? release : null);
  if (!isNewer) return state;
  startGettingReady(release);
  return state ?? { version: release.version, isReady: false };
}

/** Looks a few times a day, and only while the app is open anyway. */
export function followUpdates(): void {
  if (!canReplaceApp()) return;
  const look = () => {
    if (isCheckDue()) checkForUpdate().catch(() => undefined);
  };
  const lookFirst = () => {
    const found = readLastFound();
    if (found === undefined) look();
    else startGettingReady(found);
  };
  setTimeout(lookFirst, FIRST_CHECK_AFTER_MS);
  setInterval(look, LOOK_EVERY_MS);
}
