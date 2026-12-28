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

const TEAMS_BUNDLE_ID = "com.microsoft.teams2";
const ASK_MAC_TIMEOUT_MS = 10_000;
/** Reading `terminate` calls it. That is the Quit of the menu, which macOS lets every app ask for. */
const QUIT_WHEN_HIDDEN_SCRIPT = `ObjC.import("AppKit");
$.NSRunningApplication.runningApplicationsWithBundleIdentifier("${TEAMS_BUNDLE_ID}").js
  .filter((app) => app.hidden && !app.active)
  .forEach((app) => app.terminate);`;

function askMac(program: string, args: ReadonlyArray<string>): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(program, args, { timeout: ASK_MAC_TIMEOUT_MS }, (error, stdout) => {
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

/** Starts Teams without a window and without taking the keyboard. */
export async function openTeamsHidden(): Promise<void> {
  await askMac("/usr/bin/open", ["-g", "-j", "-b", TEAMS_BUNDLE_ID]);
}

/** Has Teams quit, unless it can be seen by then. */
export async function quitHiddenTeams(): Promise<void> {
  await askMac("/usr/bin/osascript", ["-l", "JavaScript", "-e", QUIT_WHEN_HIDDEN_SCRIPT]);
}

/** Whether somebody uses this Mac, which it also is not while it wakes up by itself at night. */
export async function isSomeoneAtMac(): Promise<boolean> {
  const assertions = await askMac("/usr/bin/pmset", ["-g", "assertions"]);
  return /^\s*UserIsActive\s+1/m.test(assertions);
}
