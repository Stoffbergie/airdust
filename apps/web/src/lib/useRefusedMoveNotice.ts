import { toast } from "@ui-sdk/react/toast";
import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { RefusedMailMove } from "@airdust/contracts";

function describeRefusedMoves(moves: ReadonlyArray<RefusedMailMove>): string | undefined {
  const [first] = moves;
  if (first === undefined) return undefined;
  if (moves.length > 1) {
    return `Apple Mail refused ${String(moves.length)} changes. The messages are back in your Inbox`;
  }
  const verb = first.action === "archive" ? "archive" : "delete";
  return `Apple Mail would not ${verb} the message from ${first.sender}. It is back in your Inbox`;
}

/** Says once when Apple Mail has refused an archive or delete, also when that was while away. */
export function useRefusedMoveNotice(revision: number): void {
  useEffect(() => {
    if (revision === 0) return;
    void callDaemonRpc<ReadonlyArray<RefusedMailMove>>("inbox.takeRefusedMoves")
      .then((moves) => {
        const text = describeRefusedMoves(moves);
        if (text !== undefined) toast(text);
      })
      .catch(() => undefined);
  }, [revision]);
}
