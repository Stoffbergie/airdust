// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/app/dataDir";

import { migrateLegacyMacDataDir } from "../store/legacyMigration.ts";

/** Resolves the owner-only data directory, moving state from the older location into place first. */
export function prepareDataDir(override: string | undefined): string {
  const dataDir = defaultDataDir({
    platform: process.platform,
    homeDir: NodeOS.homedir(),
    override,
  });
  migrateLegacyMacDataDir(dataDir, override);
  NodeFS.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(dataDir, 0o700);
  return dataDir;
}

/** Takes the token that was given, or makes one up. */
export function chooseToken(given: string | undefined): string {
  return given?.trim() || NodeCrypto.randomBytes(32).toString("hex");
}

/** Writes a token that only the owner of this computer can read. */
export function writeTokenFile(dataDir: string, name: string, token: string): void {
  const file = NodePath.join(dataDir, name);
  NodeFS.writeFileSync(file, token, { mode: 0o600 });
  NodeFS.chmodSync(file, 0o600);
}
