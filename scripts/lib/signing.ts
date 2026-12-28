// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface NotaryCredentials {
  readonly appleId: string;
  readonly password: string;
  readonly teamId: string;
}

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

export function configuredNotaryCredentials(): NotaryCredentials | null {
  const appleId = process.env["APPLE_ID"]?.trim() ?? "";
  const password =
    process.env["APPLE_APP_SPECIFIC_PASSWORD"]?.trim() ||
    process.env["APPLE_PASSWORD"]?.trim() ||
    "";
  const teamId = process.env["APPLE_TEAM_ID"]?.trim() ?? "";
  const presentCount = [appleId, password, teamId].filter((value) => value !== "").length;
  if (presentCount === 0) return null;
  if (presentCount !== 3) {
    throw new Error(
      "Incomplete Apple notarization configuration: APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD (or APPLE_PASSWORD), and APPLE_TEAM_ID must all be set together.",
    );
  }
  return { appleId, password, teamId };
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

/** Submits a signed macOS `.app` bundle to Apple's notary service and staples the ticket. */
export function notarizeAndStapleApp(appPath: string, logPrefix: string): boolean {
  const credentials = configuredNotaryCredentials();
  if (credentials === null) return false;
  runCommand(
    `verify signature on ${NodePath.basename(appPath)}`,
    "codesign",
    ["--verify", "--deep", "--strict", "--verbose=2", appPath],
    logPrefix,
  );
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-notary-"));
  const archivePath = NodePath.join(tempDir, `${NodePath.basename(appPath, ".app")}.zip`);
  try {
    runCommand(
      `zip ${NodePath.basename(appPath)} for notarization`,
      "ditto",
      ["-c", "-k", "--keepParent", appPath, archivePath],
      logPrefix,
    );
    runCommand(
      `notarize ${NodePath.basename(appPath)}`,
      "xcrun",
      [
        "notarytool",
        "submit",
        archivePath,
        "--apple-id",
        credentials.appleId,
        "--password",
        credentials.password,
        "--team-id",
        credentials.teamId,
        "--wait",
      ],
      logPrefix,
    );
    runCommand(
      `staple ${NodePath.basename(appPath)}`,
      "xcrun",
      ["stapler", "staple", appPath],
      logPrefix,
    );
    runCommand(
      `validate stapled ticket on ${NodePath.basename(appPath)}`,
      "xcrun",
      ["stapler", "validate", appPath],
      logPrefix,
    );
    return true;
  } finally {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  }
}
