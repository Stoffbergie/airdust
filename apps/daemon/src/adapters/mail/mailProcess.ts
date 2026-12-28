// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

const LOOK_TIMEOUT_MS = 3000;

export const MAIL_BUNDLE_ID = "com.apple.mail";
const MAILDUST_BUNDLE_ID = "dev.stoff.maildust";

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

async function readAppProcess(bundleId: string): Promise<AppProcess> {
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

/** Looks at Mail through Launch Services, which never starts it and never asks for permission. */
export function readMailProcess(): Promise<AppProcess> {
  return readAppProcess(MAIL_BUNDLE_ID);
}

export async function isMailRunning(): Promise<boolean> {
  return (await readMailProcess()).pid !== undefined;
}

/** Whether Maildust runs, which keeps the same Mail in the background. */
export async function isMaildustRunning(): Promise<boolean> {
  return (await readAppProcess(MAILDUST_BUNDLE_ID)).pid !== undefined;
}
