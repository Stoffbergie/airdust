import { useMemo, useState } from "react";

import type { InboxItemView } from "@airdust/contracts";

/** Which message of a chat row was opened, and whether the row has moved on to one not seen yet. */
export interface OpenedMention {
  readonly at: number | undefined;
  readonly hasNewer: boolean;
  readonly isNewerElsewhere: boolean;
}

/**
 * Keeps showing the thread a chat row had when it was picked. The row itself moves on to every
 * newer mention, which would otherwise swap the messages and the reply target under someone
 * typing.
 */
export function useOpenInboxThread(selected: InboxItemView | null) {
  const [opened, setOpened] = useState<InboxItemView | null>(selected);
  const [readAt, setReadAt] = useState(0);
  const isSameRow = opened?.id === selected?.id;
  if (!isSameRow) {
    setOpened(selected);
    setReadAt(0);
  }
  if (selected !== null && !selected.unread && selected.arrivedAt !== readAt) {
    setReadAt(selected.arrivedAt);
  }
  const { threadParentId, arrivedAt: at } = (isSameRow ? opened : selected) ?? {};
  const isNewerElsewhere = threadParentId !== selected?.threadParentId;
  const seenUpTo = Math.max(at ?? Infinity, readAt);
  const isNewerHere =
    selected?.kind === "channel" && selected.unread && selected.arrivedAt > seenUpTo;
  const openedMention: OpenedMention = {
    at,
    hasNewer: isNewerElsewhere || isNewerHere,
    isNewerElsewhere,
  };
  const openItem = useMemo(
    () => (selected !== null && isNewerElsewhere ? { ...selected, threadParentId } : selected),
    [selected, isNewerElsewhere, threadParentId],
  );
  return { openItem, openedMention, showNewestThread: () => setOpened(null) };
}
