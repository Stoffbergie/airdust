import { useMemo, useState } from "react";

import type { InboxItemView } from "@airdust/contracts";

/**
 * Keeps showing the thread a chat row had when it was picked. The row itself moves on to every
 * newer mention, which would otherwise swap the messages and the reply target under someone
 * typing.
 */
export function useOpenInboxThread(selected: InboxItemView | null) {
  const [opened, setOpened] = useState<InboxItemView | null>(selected);
  const isSameRow = opened?.id === selected?.id;
  if (!isSameRow) setOpened(selected);
  const threadParentId = isSameRow ? opened?.threadParentId : selected?.threadParentId;
  const hasNewerMention = threadParentId !== selected?.threadParentId;
  const openItem = useMemo(
    () => (selected !== null && hasNewerMention ? { ...selected, threadParentId } : selected),
    [selected, hasNewerMention, threadParentId],
  );
  return { openItem, hasNewerMention, showNewestThread: () => setOpened(null) };
}
