import { useEffect } from "react";

import type { SystemPermissionsState } from "./workspaceTypes.ts";

const CHECK_EVERY_MS = 2_500;

/** What macOS lets Airdust read. Looks again every few seconds while something is refused. */
export function usePermissionChecks(
  source: {
    readonly permissions: SystemPermissionsState;
    readonly recheckPermissions: () => Promise<void>;
  },
  options?: { readonly pollUnknownCalendar?: boolean },
) {
  const { permissions, recheckPermissions } = source;
  const canReadFiles = permissions.fullDiskAccess !== "denied";
  const canReadCalendars =
    permissions.calendar === "granted" || permissions.calendar === "not_applicable";
  const shouldPollCalendar =
    permissions.calendar === "denied" ||
    (options?.pollUnknownCalendar === true && permissions.calendar === "unknown");
  const isWaiting = !canReadFiles || shouldPollCalendar;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = window.setInterval(() => void recheckPermissions(), CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [isWaiting, recheckPermissions]);
  return { canReadFiles, canReadCalendars, canAskForCalendars: permissions.calendar === "unknown" };
}
