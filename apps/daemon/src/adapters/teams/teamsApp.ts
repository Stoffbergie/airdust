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
