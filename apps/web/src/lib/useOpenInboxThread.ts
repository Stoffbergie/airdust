import { useMemo, useState } from "react";

import type { InboxItem } from "./workspaceTypes.ts";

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
function useRowThread(item: InboxItem | null, openedAs: string) {
  const [picked, setPicked] = useState<PickedThread | null>(null);
  const rowKey = describeRow(openedAs, item?.threadParentId);
  const isRowThreadPicked = picked?.rowKey === rowKey;
  return {
    rowThreadId: isRowThreadPicked ? picked.parentId : (item?.threadParentId ?? null),
    isRowThreadPicked,
    pickRowThread: (parentId: string | null) => setPicked({ rowKey, parentId }),
    /** The same thread, by the message it turned out to start with. */
    pickMovedThread: (parentId: string) =>
      setPicked({ rowKey: describeRow(openedAs, parentId), parentId }),
    forgetPicked: () => setPicked(null),
  };
}

/**
 * Whether something that is still open is open as it was. Going to what its message quotes can put
 * that message in a thread, which is opened then.
 */
function isSameOpening(
  opened: InboxItem | null,
  selected: InboxItem | null,
  goneToId: string | null,
): boolean {
  const isInQuotedThread =
    opened?.arrivedAt === selected?.arrivedAt &&
    opened?.threadParentId === undefined &&
    selected?.threadParentId === goneToId;
  return (opened === null) === (selected === null) && !isInQuotedThread;
}

/**
 * A newer reply in the thread of the row is elsewhere too, once that thread was closed. Nothing is
 * newer without a row, or in one that shows what the person wrote.
 */
function describeOpenedMention(
  selected: InboxItem | null,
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
export function useOpenInboxThread(selected: InboxItem | null, openedAs: string) {
  const [opened, setOpened] = useState<InboxItem | null>(selected);
  const [openedKey, setOpenedKey] = useState(openedAs);
  const [readAt, setReadAt] = useState(0);
  const [goneToId, noteGoneTo] = useState<string | null>(null);
  const isStillOpen = openedKey === openedAs && isSameOpening(opened, selected, goneToId);
  if (!isStillOpen) {
    setOpened(selected);
    setOpenedKey(openedAs);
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
  const { forgetPicked, pickMovedThread, ...rowThread } = useRowThread(openItem, openedAs);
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
