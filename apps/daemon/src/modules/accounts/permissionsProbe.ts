// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { AccountSummary, SystemPermissionsState } from "@airdust/contracts";

/** Probes whether the running daemon process currently holds macOS Full Disk Access. */
export function probeFullDiskAccess(
  mode: "live" | "local-fixtures",
): SystemPermissionsState["fullDiskAccess"] {
  if (mode !== "live" || process.platform !== "darwin") {
    return "not_applicable";
  }
  const home = NodeOS.homedir();
  const candidates = [
    NodePath.join(home, "Library", "Mail"),
    NodePath.join(home, "Library", "Accounts", "Accounts4.sqlite"),
    NodePath.join(home, "Library", "Group Containers", "group.com.apple.notes"),
    NodePath.join(home, "Library", "Group Containers", "group.com.apple.reminders"),
  ];
  for (const target of candidates) {
    try {
      const stat = NodeFS.statSync(target);
      if (stat.isDirectory()) {
        NodeFS.readdirSync(target);
      } else {
        const fd = NodeFS.openSync(target, "r");
        NodeFS.closeSync(fd);
      }
      return "granted";
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EACCES") {
        return "denied";
      }
    }
  }
  return "denied";
}

/** Resolves current macOS EventKit calendar access state from live sync results. */
export function resolveCalendarPermission(
  mode: "live" | "local-fixtures",
  accounts: ReadonlyArray<AccountSummary>,
  lastEventKitStatus: "unknown" | "granted" | "denied" | "not_asked",
): SystemPermissionsState["calendar"] {
  if (mode !== "live" || process.platform !== "darwin") {
    return "not_applicable";
  }
  if (lastEventKitStatus === "denied") {
    return "denied";
  }
  if (lastEventKitStatus === "not_asked") {
    return "unknown";
  }
  if (lastEventKitStatus === "granted" || accounts.some((a) => a.source === "calendar")) {
    return "granted";
  }
  return lastEventKitStatus;
}
