import { DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";

import type { WorkspaceProblem } from "../components/WorkspaceNotice.tsx";
import { WAITING_FOR_MAIL } from "./heldMailActions.ts";
import type { useAirdustWorkspace } from "./useAirdustWorkspace.ts";
import type { SourceSetupId } from "./workspaceTypes.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function describeConnectionProblem({ snapshot, connectionLost, loadError }: Workspace) {
  if (snapshot === null && loadError !== null && loadError !== DAEMON_UNREACHABLE_MESSAGE) {
    return `Airdust could not load your workspace. ${loadError}`;
  }
  if (snapshot === null && (connectionLost || loadError !== null)) {
    return "Waiting for Airdust’s background service to start.";
  }
  if (connectionLost) {
    return "Airdust’s background service stopped responding. What you see may be out of date.";
  }
  return loadError !== null ? `Airdust could not refresh. ${loadError}` : null;
}

/** The one problem the window tells about, the most urgent first. */
export function resolveWorkspaceProblem(ws: Workspace): WorkspaceProblem | null {
  const connectionProblem = describeConnectionProblem(ws);
  if (connectionProblem !== null) return { message: connectionProblem };
  const troubled = ws.sources.filter((entry) => entry.notice !== undefined);
  const lostAccess = troubled.find((entry) => entry.freshness === "permission_required");
  const signedOut = troubled.find((entry) => entry.freshness === "reconnect_required");
  const isMailWaiting = ws.snapshot?.unsentMail?.some(
    ({ reason }) => reason === "waiting_for_mail",
  );
  const other = isMailWaiting ? { notice: WAITING_FOR_MAIL, freshness: undefined } : troubled[0];
  const source = lostAccess ?? signedOut ?? other;
  if (source?.notice === undefined) return null;
  const openSetup = (step: SourceSetupId) => {
    ws.setSetupOrigin("settings");
    ws.setSetupStep(step);
  };
  if (source.freshness === "permission_required") {
    return {
      message: source.notice,
      fix: { label: "Fix access", onSelect: () => openSetup("permissions") },
    };
  }
  if (source.freshness === "reconnect_required") {
    return {
      message: source.notice,
      fix: { label: "Reconnect", onSelect: () => openSetup(source.id) },
    };
  }
  return { message: source.notice };
}
