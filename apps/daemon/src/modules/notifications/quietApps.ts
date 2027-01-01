// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { NotifyingApp } from "@airdust/contracts";
import { NOTIFYING_APP_IDS } from "@airdust/shared/notifications/notifyingApps";

import { asRecord, asRecords } from "../../formats/jsonValue.ts";
import { parsePlist } from "../../formats/plistFile.ts";
import { probeFullDiskAccess } from "../accounts/permissionsProbe.ts";

const SETTINGS_PATH =
  "Library/Group Containers/group.com.apple.usernoted/Library/Preferences/group.com.apple.usernoted.plist";
/** Set in the flags of an app while "Allow notifications" is on for it. */
const ALLOWED_FLAG = 1 << 25;

/**
 * Lists the apps whose notifications the person turned off in System Settings. An app that macOS
 * says nothing about is left out, so the list is empty where its settings cannot be read. Without
 * Full Disk Access macOS might ask about them, so nothing is touched then.
 */
export async function listQuietApps(): Promise<ReadonlyArray<NotifyingApp>> {
  if (probeFullDiskAccess("live") === "denied") return [];
  try {
    const bytes = await NodeFSP.readFile(NodePath.join(NodeOS.homedir(), SETTINGS_PATH));
    const apps = asRecords(asRecord(parsePlist(bytes))["apps"]);
    return NotifyingApp.literals.filter((app) => {
      const flags = apps.find((entry) => entry["bundle-id"] === NOTIFYING_APP_IDS[app])?.["flags"];
      return typeof flags === "number" && (flags & ALLOWED_FLAG) === 0;
    });
  } catch {
    return [];
  }
}
