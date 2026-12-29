import { useMemo, useState } from "react";

import type { InboxItemView } from "@airdust/contracts";

/** Which message of a chat row was opened, and whether the row has moved on to one not seen yet. */
export interface OpenedMention {
  readonly at: number | undefined;
  readonly hasNewer: boolean;
  readonly isNewerElsewhere: boolean;
}

interface PickedThread {
  readonly rowKey: string;
  readonly parentId: string | null;
}

function describeRow(id = "", threadParentId = ""): string {
  return `${id} ${threadParentId}`;
}

/** The thread beside the conversation: the one the row is for, until another is picked or none. */
function useRowThread(item: InboxItemView | null) {
  const [picked, setPicked] = useState<PickedThread | null>(null);
  const rowKey = describeRow(item?.id, item?.threadParentId);
  const isRowThreadPicked = picked?.rowKey === rowKey;
  return {
    rowThreadId: isRowThreadPicked ? picked.parentId : (item?.threadParentId ?? null),
    isRowThreadPicked,
    pickRowThread: (parentId: string | null) => setPicked({ rowKey, parentId }),
    /** The same thread, by the message it turned out to start with. */
    pickMovedThread: (parentId: string) =>
      setPicked({ rowKey: describeRow(item?.id, parentId), parentId }),
    forgetPicked: () => setPicked(null),
  };
}

/**
 * Whether a row is still open as it was. Going to what its message quotes can put that message in a
 * thread, which is opened then.
 */
function isSameOpening(
  opened: InboxItemView | null,
  selected: InboxItemView | null,
  goneToId: string | null,
): boolean {
  const isInQuotedThread =
    opened?.arrivedAt === selected?.arrivedAt &&
    opened?.threadParentId === undefined &&
    selected?.threadParentId === goneToId;
  return opened?.id === selected?.id && !isInQuotedThread;
}

/**
 * A newer reply in the thread of the row is elsewhere too, once that thread was closed. Nothing is
 * newer without a row, or in one that shows what the person wrote.
 */
function describeOpenedMention(
  selected: InboxItemView | null,
  opened: {
    readonly at: number | undefined;
    readonly isInOtherThread: boolean;
    readonly seenUpTo: number;
    readonly shownThreadId: string | null;
  },
): OpenedMention {
  const { at, isInOtherThread, seenUpTo, shownThreadId } = opened;
  if (selected === null) return { at, hasNewer: false, isNewerElsewhere: false };
  const { kind, unread, arrivedAt, threadParentId } = selected;
  const isNewerHere = kind === "channel" && unread && arrivedAt > seenUpTo;
  const isThreadClosed = threadParentId !== undefined && threadParentId !== shownThreadId;
  const isNewerInOther =
    isInOtherThread && at !== arrivedAt && (unread || arrivedAt > (at ?? Infinity));
  const isNewerElsewhere = isNewerInOther || (isNewerHere && isThreadClosed);
  return { at, hasNewer: isNewerElsewhere || isNewerHere, isNewerElsewhere };
}

/**
 * Keeps showing the thread a chat row had when it was picked. The row itself moves on to every
 * newer mention, which would otherwise swap the messages and the reply target under someone
 * typing.
 */
export function useOpenInboxThread(selected: InboxItemView | null) {
  const [opened, setOpened] = useState<InboxItemView | null>(selected);
  const [readAt, setReadAt] = useState(0);
  const [goneToId, noteGoneTo] = useState<string | null>(null);
  const isStillOpen = isSameOpening(opened, selected, goneToId);
  if (!isStillOpen) {
    setOpened(selected);
    setReadAt(0);
    noteGoneTo(null);
  }
  if (selected !== null && !selected.unread && selected.arrivedAt !== readAt) {
    setReadAt(selected.arrivedAt);
  }
  const { threadParentId, arrivedAt: at } = (isStillOpen ? opened : selected) ?? {};
  const isInOtherThread = threadParentId !== selected?.threadParentId;
  const openItem = useMemo(
    () => (selected !== null && isInOtherThread ? { ...selected, threadParentId } : selected),
    [selected, isInOtherThread, threadParentId],
  );
  const { forgetPicked, pickMovedThread, ...rowThread } = useRowThread(openItem);
  const openedMention = describeOpenedMention(
    selected?.answeredArrivedAt === undefined ? selected : null,
    {
      at,
      isInOtherThread,
      seenUpTo: Math.max(at ?? Infinity, readAt),
      shownThreadId: rowThread.rowThreadId,
    },
  );
  const followRowThread = (parentId: string) => {
    const isOfRow =
      rowThread.rowThreadId === openItem?.threadParentId || parentId === selected?.threadParentId;
    if (!isOfRow) return rowThread.pickRowThread(parentId);
    setOpened((item) => item && { ...item, threadParentId: parentId });
    pickMovedThread(parentId);
  };
  const showNewestThread = () => {
    setOpened(null);
    forgetPicked();
  };
  return {
    openItem,
    openedMention,
    showNewestThread,
    noteGoneTo,
    followRowThread,
    ...rowThread,
  };
}
