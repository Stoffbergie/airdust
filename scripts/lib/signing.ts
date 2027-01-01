// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";

const APPLE_IDENTITY_PREFIXES = [
  "Developer ID Application:",
  "Developer ID Installer:",
  "3rd Party Mac Developer Application:",
  "3rd Party Mac Developer Installer:",
] as const;

export function configuredDeveloperIdentity(): string | null {
  const value = process.env["APPLE_SIGNING_IDENTITY"]?.trim();
  return value ? value : null;
}

/** Strips Apple's certificate-type prefix for `electron-builder`'s `mac.identity`. */
export function electronBuilderMacIdentity(identity: string): string {
  const trimmed = identity.trim();
  for (const prefix of APPLE_IDENTITY_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
  }
  return trimmed;
}

export function runCommand(
  name: string,
  command: string,
  args: ReadonlyArray<string>,
  logPrefix: string,
): void {
  console.log(`[${logPrefix}] ${name}`);
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`${name} failed.`);
  }
}

export function hasDeveloperIdSignature(appPath: string): boolean {
  const result = NodeChildProcess.spawnSync("codesign", ["-dvv", appPath], { encoding: "utf8" });
  return (
    result.status === 0 &&
    /^Authority=Developer ID Application:/m.test(`${result.stdout}\n${result.stderr}`)
  );
}
