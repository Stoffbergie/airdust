import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MailAccessNews, RefusedMailMove } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";
import { tellMailAccess } from "./inboxMoves.ts";

function describeRefusedMove({ action, sender, folderName }: RefusedMailMove): string {
  if (action === "folder") {
    return `move the message from ${sender} to ${folderName ?? "that folder"}`;
  }
  if (action === "back") return `move the message from ${sender} back to the inbox`;
  return `${action === "archive" ? "archive" : "delete"} the message from ${sender}`;
}

function describeRefusedMoves(moves: ReadonlyArray<RefusedMailMove>): string | undefined {
  const [first] = moves;
  if (first === undefined) return undefined;
  const isBackInNew = moves.every(({ action }) => action !== "back");
  if (moves.length > 1) {
    const refused = `Apple Mail refused ${String(moves.length)} changes`;
    return isBackInNew ? `${refused}. The messages are back in New` : refused;
  }
  const refused = `Apple Mail would not ${describeRefusedMove(first)}`;
  return isBackInNew ? `${refused}. It is back in New` : refused;
}

/** Says once when Apple Mail or macOS has refused a move, also when that was while away. */
export function useRefusedMoveNotice(revision: number): void {
  useEffect(() => {
    if (revision === 0) return;
    void callDaemonRpc<ReadonlyArray<RefusedMailMove>>("inbox.takeRefusedMoves")
      .then((moves) => {
        const text = describeRefusedMoves(moves);
        if (text !== undefined) tell(text, { outlivesWindow: true });
      })
      .catch(() => undefined);
    void callDaemonRpc<MailAccessNews | null>("inbox.takeMailAccess")
      .then((news) => {
        if (news !== null) tellMailAccess(news);
      })
      .catch(() => undefined);
  }, [revision]);
}
