// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

import { defaultDataDir } from "@airdust/shared/dataDir";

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
