// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

import type { SlackInstallFlavor } from "./slackProfile.ts";

interface SecurityExecResult {
  readonly stdout: string;
  readonly error: NodeChildProcess.ExecFileException | null;
}

type KeychainReadResult =
  | { readonly ok: true; readonly password: Buffer }
  | { readonly ok: false; readonly reason: "not_found" | "denied" };

const SLACK_SAFE_STORAGE_SERVICE = "Slack Safe Storage";

const SLACK_KEYCHAIN_ACCOUNTS: Record<SlackInstallFlavor, ReadonlyArray<string>> = {
  "app-store": ["Slack App Store Key", "Slack", "Slack Key"],
  dmg: ["Slack", "Slack Key", "Slack App Store Key"],
};

function execMacSecurity(args: ReadonlyArray<string>): Promise<SecurityExecResult> {
  return new Promise<SecurityExecResult>((resolve) => {
    NodeChildProcess.execFile(
      "/usr/bin/security",
      [...args],
      { encoding: "utf8", timeout: 30_000 },
      (error, stdout) => {
        resolve({ error, stdout });
      },
    );
  });
}

function isKeychainItemNotFound(result: SecurityExecResult): boolean {
  return result.error?.code === 44;
}

/** Reads the password Slack Desktop encrypts its cookies with, which may make macOS ask. */
export async function readSlackSafeStorageKeychain(
  flavor: SlackInstallFlavor,
): Promise<KeychainReadResult> {
  for (const account of SLACK_KEYCHAIN_ACCOUNTS[flavor]) {
    const result = await execMacSecurity([
      "find-generic-password",
      "-w",
      "-s",
      SLACK_SAFE_STORAGE_SERVICE,
      "-a",
      account,
    ]);
    if (result.error === null) {
      return { ok: true, password: Buffer.from(result.stdout.trimEnd(), "utf8") };
    }
    if (!isKeychainItemNotFound(result)) {
      return { ok: false, reason: "denied" };
    }
  }
  return { ok: false, reason: "not_found" };
}
