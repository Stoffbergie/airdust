import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MailAccessNews, RefusedMailMove } from "@airdust/contracts";

import { tell } from "./headerNotices.ts";
import { tellMailAccess } from "./inboxMoves.ts";

function describeRefusedMove({ action, sender, folderName }: RefusedMailMove): string {
  if (action === "folder") {
    return `move the message from ${sender} to ${folderName ?? "that folder"}`;
  }
  return `${action === "archive" ? "archive" : "delete"} the message from ${sender}`;
}

function describeRefusedMoves(moves: ReadonlyArray<RefusedMailMove>): string | undefined {
  const [first] = moves;
  if (first === undefined) return undefined;
  if (moves.length > 1) {
    return `Apple Mail refused ${String(moves.length)} changes. The messages are back in your Inbox`;
  }
  return `Apple Mail would not ${describeRefusedMove(first)}. It is back in your Inbox`;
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
