import { useEffect, useRef } from "react";

import type { SystemPermissionsState } from "../../workspace/workspaceTypes.ts";

const CHECK_EVERY_MS = 2_500;

/** What macOS lets Airdust read. Looks again every few seconds while something is refused. */
export function usePermissionChecks(
  source: {
    readonly permissions: SystemPermissionsState;
    readonly recheckPermissions: () => Promise<void>;
  },
  options?: {
    readonly pollUnknownCalendar?: boolean;
    readonly scope?: "both" | "files" | "calendars" | "none";
  },
) {
  const { permissions, recheckPermissions } = source;
  const recheckRef = useRef(recheckPermissions);
  useEffect(() => {
    recheckRef.current = recheckPermissions;
  }, [recheckPermissions]);
  const canReadFiles = permissions.fullDiskAccess !== "denied";
  const canReadCalendars =
    permissions.calendar === "granted" || permissions.calendar === "not_applicable";
  const scope = options?.scope ?? "both";
  const watchesFiles = scope === "both" || scope === "files";
  const watchesCalendars = scope === "both" || scope === "calendars";
  const shouldPollCalendar =
    watchesCalendars &&
    (permissions.calendar === "denied" ||
      (options?.pollUnknownCalendar === true && permissions.calendar === "unknown"));
  const isWaiting = (watchesFiles && !canReadFiles) || shouldPollCalendar;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = window.setInterval(() => void recheckRef.current(), CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [isWaiting]);
  return { canReadFiles, canReadCalendars, canAskForCalendars: permissions.calendar === "unknown" };
}
