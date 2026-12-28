import type { DatabaseSync } from "node:sqlite";

import type { AccountSummary, SystemPermissionsState } from "@airdust/contracts";

import { probeFullDiskAccess, resolveCalendarPermission } from "../adapters/permissionsProbe.ts";
import { queryOnboardingCompleted } from "./OnboardingState.ts";
import type { LiveSyncState } from "./WorkspaceSnapshotQuery.ts";

/** What the person allowed so far, and whether the setup is done. */
export function buildPermissionsState(
  db: DatabaseSync,
  mode: "live" | "local-fixtures",
  accounts: ReadonlyArray<AccountSummary>,
  eventKitStatus: LiveSyncState["eventKitStatus"] | undefined,
): SystemPermissionsState {
  return {
    fullDiskAccess: probeFullDiskAccess(mode),
    calendar: resolveCalendarPermission(mode, accounts, eventKitStatus ?? "unknown"),
    onboardingCompleted: queryOnboardingCompleted(db, mode),
  };
}
