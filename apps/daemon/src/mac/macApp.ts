// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeTimersPromises from "node:timers/promises";

const LOOK_TIMEOUT_MS = 3000;
const PACE_TIMEOUT_MS = 5000;
const WAIT_INTERVAL_MS = 500;

/** How an app runs. Quiet is without a Dock icon, hidden is with one but no window in sight. */
export interface AppProcess {
  readonly pid: number | undefined;
  readonly isQuiet: boolean;
  readonly isHidden: boolean;
}

/** Runs a program of macOS and gives what it printed, or nothing when it failed. */
export function readProgram(
  path: string,
  args: ReadonlyArray<string>,
  timeoutMs: number,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      path,
      [...args],
      { encoding: "utf8", timeout: timeoutMs },
      (error, stdout) => resolve(error === null ? stdout : undefined),
    );
  });
}

/** Looks at an app through Launch Services, which never starts it or asks for permission. */
export async function readAppProcess(bundleId: string): Promise<AppProcess> {
  const args = ["info", "-long", bundleId];
  const text = (await readProgram("/usr/bin/lsappinfo", args, LOOK_TIMEOUT_MS)) ?? "";
  const pid = Number(/"pid"\s*=\s*(\d+)/.exec(text)?.[1] ?? 0);
  if (pid === 0) return { pid: undefined, isQuiet: false, isHidden: false };
  return {
    pid,
    isQuiet: /"ApplicationType"\s*=\s*"UIElement"/.test(text),
    isHidden: /"Hidden"\s*=\s*true/.test(text),
  };
}

/**
 * Lets an app work on the efficiency cores while nobody looks at it, or on all of them again.
 * Returns whether macOS did so.
 */
export async function setBackgroundPace(pid: number, isBackground: boolean): Promise<boolean> {
  const args = [isBackground ? "-b" : "-B", "-p", String(pid)];
  const answer = await readProgram("/usr/sbin/taskpolicy", args, PACE_TIMEOUT_MS);
  return answer !== undefined;
}

/** Asks every moment whether something is so, until it is or the time is up. */
export async function waitUntil(isSo: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!(await isSo())) {
    if (Date.now() >= deadline) return false;
    await NodeTimersPromises.setTimeout(WAIT_INTERVAL_MS);
  }
  return true;
}
