// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

/** Asks macOS for the password the Teams app locks its cookies with, which may ask the person. */
export function readTeamsSafeStorageKeychain(): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    NodeChildProcess.execFile(
      "/usr/bin/security",
      [
        "find-generic-password",
        "-w",
        "-s",
        "Microsoft Teams Safe Storage",
        "-a",
        "Microsoft Teams",
      ],
      { encoding: "utf8", timeout: 30_000 },
      (err, stdout) => {
        if (err !== null) {
          reject(new Error("Keychain access for Microsoft Teams Safe Storage was denied."));
          return;
        }
        resolve(Buffer.from(stdout.trimEnd(), "utf8"));
      },
    );
  });
}

/** Whether the Teams app is open. */
export function isTeamsAppRunningOnMac(): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(false);
  const uid = process.getuid?.();
  const args = uid === undefined ? ["-x", "MSTeams"] : ["-u", String(uid), "-x", "MSTeams"];
  return new Promise((resolve) => {
    NodeChildProcess.execFile("/usr/bin/pgrep", args, { timeout: 2_000 }, (err) =>
      resolve(err === null),
    );
  });
}

export const TEAMS_BUNDLE_ID = "com.microsoft.teams2";
const ASK_MAC_TIMEOUT_MS = 10_000;
const START_TIMEOUT_MS = 15_000;
/** Reading `terminate` calls it. That is the Quit of the menu, which macOS lets every app ask for. */
const QUIT_WHEN_HIDDEN_SCRIPT = `ObjC.import("AppKit");
$.NSRunningApplication.runningApplicationsWithBundleIdentifier("${TEAMS_BUNDLE_ID}").js
  .filter((app) => app.hidden && !app.active)
  .forEach((app) => app.terminate);`;

const QUIT_WHEN_UNUSED_SCRIPT = `ObjC.import("AppKit");
$.NSRunningApplication.runningApplicationsWithBundleIdentifier("${TEAMS_BUNDLE_ID}").js
  .filter((app) => !app.active)
  .forEach((app) => app.terminate);`;

/**
 * Teams comes to the front once while it starts, also when it was asked to start hidden. This hides
 * it at that moment and gives the keyboard back. A Teams that somebody opens later is left alone.
 */
const KEEP_HIDDEN_SCRIPT = `ObjC.import("AppKit");
const workspace = $.NSWorkspace.sharedWorkspace;
const endsAtMs = Date.now() + ${String(START_TIMEOUT_MS)};
let appBefore;
let wasInFront = false;
let isDone = false;
while (!isDone && Date.now() < endsAtMs) {
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
  const teams = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("${TEAMS_BUNDLE_ID}").js[0];
  if (teams === undefined) continue;
  if (!teams.active) {
    appBefore = workspace.frontmostApplication;
    isDone = wasInFront && teams.hidden;
  }
  if (!teams.hidden) teams.hide;
  if (teams.active) {
    wasInFront = true;
    if (appBefore !== undefined && !appBefore.isNil()) appBefore.activateWithOptions(0);
  }
}`;

function askMac(
  program: string,
  args: ReadonlyArray<string>,
  timeoutMs = ASK_MAC_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(program, args, { timeout: timeoutMs }, (error, stdout) => {
      if (error === null) resolve(stdout);
      else reject(error);
    });
  });
}

/** One run of the Teams app. macOS numbers every start of an app. */
export interface TeamsRun {
  readonly id: string;
  /** Whether its windows can be on screen, as when somebody opened it. */
  readonly isShown: boolean;
}

/** Finds the Teams app when it is open. */
export async function findTeamsRun(): Promise<TeamsRun | undefined> {
  const found = await askMac("/usr/bin/lsappinfo", ["find", `bundleID=${TEAMS_BUNDLE_ID}`]);
  const id = /ASN:0x[0-9a-f]+-0x[0-9a-f]+/.exec(found)?.[0];
  if (id === undefined) return undefined;
  const shown = await askMac("/usr/bin/lsappinfo", ["-nonames", "visibleProcessList"]);
  return { id, isShown: shown.includes(`${id}:`) };
}

/**
 * What macOS gives Teams when it opens it at login. Teams then renews every account in the
 * background. Otherwise it renews only the one it shows first, until its window is seen.
 */
const OPENED_AT_LOGIN = "msteams:system-initiated";

/** Starts Teams without a window. */
export async function openTeamsHidden(): Promise<void> {
  const args = ["-g", "-j", "-b", TEAMS_BUNDLE_ID, "--args", OPENED_AT_LOGIN];
  await askMac("/usr/bin/open", args);
}

/** Keeps a Teams that just started out of sight, until it has settled in the background. */
export async function keepTeamsHidden(): Promise<void> {
  const watch = ["-l", "JavaScript", "-e", KEEP_HIDDEN_SCRIPT];
  await askMac("/usr/bin/osascript", watch, START_TIMEOUT_MS + ASK_MAC_TIMEOUT_MS);
}

/** Whether an open Teams can start again unnoticed: it is not in front and keeps nothing awake. */
export async function canRestartTeams({ id }: TeamsRun): Promise<boolean> {
  const inFront = await askMac("/usr/bin/lsappinfo", ["front"]);
  if (inFront.includes(id)) return false;
  const awake = await askMac("/usr/bin/pmset", ["-g", "assertions"]);
  return !/MSTeams|Microsoft Teams/i.test(awake);
}

/** Has a Teams that is open but not in front quit, as with the Quit of its menu. */
export async function quitUnusedTeams(): Promise<void> {
  await askMac("/usr/bin/osascript", ["-l", "JavaScript", "-e", QUIT_WHEN_UNUSED_SCRIPT]);
}

/** Has Teams quit, unless it can be seen by then. */
export async function quitHiddenTeams(): Promise<void> {
  await askMac("/usr/bin/osascript", ["-l", "JavaScript", "-e", QUIT_WHEN_HIDDEN_SCRIPT]);
}
