import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatReactionView, ChatReactorsView } from "@airdust/contracts";

/**
 * Reads who gave a message one reaction once that is wanted, and again when something about it
 * changes.
 */
export function useReactors(
  itemId: string,
  reaction: ChatReactionView,
  isWanted: boolean,
): ChatReactorsView | undefined {
  const [reactors, setReactors] = useState<ChatReactorsView>();
  const { emoji } = reaction;
  const shownNow = isWanted ? JSON.stringify(reaction) : undefined;
  useEffect(() => {
    if (shownNow === undefined) return;
    let isCurrent = true;
    void callDaemonRpc<ChatReactorsView | null>("chat.getReactors", { itemId, emoji })
      .then((read) => {
        if (isCurrent) setReactors(read ?? undefined);
      })
      .catch(() => {
        if (isCurrent) setReactors(undefined);
      });
    return () => {
      isCurrent = false;
    };
  }, [itemId, emoji, shownNow]);
  return reactors;
}
