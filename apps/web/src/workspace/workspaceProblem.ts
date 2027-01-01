import { DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";

import { WAITING_FOR_MAIL } from "../modules/mail/reply/heldMailActions.ts";
import type { FailureNotice } from "../window/notices.ts";
import type { useAirdustWorkspace } from "./useAirdustWorkspace.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** Why what is on screen may be out of date, or nothing. */
export function describeConnectionProblem({
  snapshot,
  connectionLost,
  loadError,
}: Workspace): FailureNotice | null {
  if (snapshot === null && loadError !== null && loadError.text !== DAEMON_UNREACHABLE_MESSAGE) {
    return { ...loadError, text: `Airdust could not load your workspace. ${loadError.text}` };
  }
  if (snapshot === null && (connectionLost || loadError !== null)) {
    return { text: "Waiting for Airdust’s background service to start." };
  }
  if (connectionLost && loadError?.report === undefined) {
    return {
      text: "Airdust’s background service stopped responding. What you see may be out of date.",
    };
  }
  if (loadError === null) return null;
  return { ...loadError, text: `Airdust could not refresh. ${loadError.text}` };
}

/** One thing a source needs, and what opens to put it right. */
export interface SourceProblem {
  readonly message: string;
  readonly opens: "settings" | "unsent";
  readonly onResolve: () => void;
}

function describeSignedOut({ accounts }: Workspace, source: Workspace["sources"][number]) {
  const enabled = accounts.filter(({ source: id, enabled: isOn }) => id === source.id && isOn);
  if (enabled.some(({ freshness }) => freshness === "permission_required")) {
    return source.notice ?? "";
  }
  const names = enabled
    .filter(({ freshness }) => freshness === "reconnect_required")
    .map(({ label }) => label.trim())
    .filter((label) => label !== "");
  if (names.length === 0) return source.notice ?? "";
  const listed =
    names.length <= 2
      ? names.join(" and ")
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  return `${listed} ${names.length === 1 ? "needs" : "need"} you to sign in`;
}

/** What the sources need from the person, the most urgent first. */
export function findSourceProblem(ws: Workspace): SourceProblem | null {
  const troubled = ws.sources.filter((source) => source.notice !== undefined);
  const lostAccess = troubled.find((source) => source.freshness === "permission_required");
  if (lostAccess?.notice !== undefined) {
    return {
      message: lostAccess.notice,
      opens: "settings",
      onResolve: () => ws.openSettings("general"),
    };
  }
  const signedOut = troubled.find((source) => source.freshness === "reconnect_required");
  if (signedOut !== undefined) {
    return {
      message: describeSignedOut(ws, signedOut),
      opens: "settings",
      onResolve: () => ws.openSettings(signedOut.id),
    };
  }
  const isMailWaiting = ws.snapshot?.unsentMail?.some(
    ({ reason }) => reason === "waiting_for_mail",
  );
  if (isMailWaiting === true) {
    return {
      message: WAITING_FOR_MAIL,
      opens: "unsent",
      onResolve: () => ws.setSection("outbox"),
    };
  }
  const [other] = troubled;
  if (other?.notice === undefined) return null;
  return {
    message: other.notice,
    opens: "settings",
    onResolve: () => ws.openSettings(other.id),
  };
}
