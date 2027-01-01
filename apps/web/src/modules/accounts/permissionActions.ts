import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { showFailure } from "../../window/notices.ts";
import type { WorkspaceActionContext } from "../../workspace/workspaceActions.ts";

let runningRecheck: Promise<void> | undefined;

/** Shares one recheck between everyone who asks, because it takes a moment. */
export function recheckPermissions(ctx: WorkspaceActionContext): Promise<void> {
  runningRecheck ??= callDaemonRpc("system.recheckPermissions", {})
    .then(() => ctx.refreshSnapshot())
    .catch((err: unknown) => showFailure(err, "The permissions could not be checked"))
    .finally(() => {
      runningRecheck = undefined;
    });
  return runningRecheck;
}

let runningCalendarAsk: Promise<boolean> | undefined;

/** Lets macOS ask for access to the calendar. Only for somebody who chose to allow it. */
export function askForCalendarAccess(
  ctx: WorkspaceActionContext,
  options?: { readonly enableOnGrant?: boolean | undefined },
): Promise<boolean> {
  const payload = options?.enableOnGrant === true ? { enableOnGrant: true } : {};
  runningCalendarAsk ??= callDaemonRpc("calendar.askForAccess", payload)
    .then(async () => {
      await ctx.refreshSnapshot();
      return true;
    })
    .catch((err: unknown) => {
      showFailure(err, "macOS could not ask for your calendar");
      return false;
    })
    .finally(() => {
      runningCalendarAsk = undefined;
    });
  return runningCalendarAsk;
}
