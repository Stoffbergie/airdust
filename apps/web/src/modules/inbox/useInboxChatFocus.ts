import { type RefObject, useRef, useState } from "react";

import type { InboxItem } from "../../workspace/workspaceTypes.ts";

interface InboxPicking {
  readonly items: ReadonlyArray<InboxItem>;
  /** With the thread its row had when it was opened. */
  readonly selectedItem: InboxItem | null;
  /** The thread that is open beside the picked chat. */
  readonly openThreadId: string | null;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
}

/**
 * Puts the cursor where a message is written when a chat is clicked in the Inbox, and leaves it in
 * the list while the keys go through it. A row of a thread writes in the thread, which takes the
 * cursor itself once it is there.
 */
export function useInboxChatFocus(picking: InboxPicking): {
  readonly chatBoxRef: RefObject<HTMLDivElement | null>;
  /** How often the picked row was clicked since the keys last picked one. */
  readonly clickCount: number;
  readonly pickItem: InboxPicking["onSelectItem"];
  /**
   * Writes in what is open. When the row leads to another place than when it was opened, a thread
   * or the main chat, it goes there first. So it does for an unread thread that was closed.
   */
  readonly clickSelected: (id: string) => void;
} {
  const { items, selectedItem, openThreadId } = picking;
  const chatBoxRef = useRef<HTMLDivElement>(null);
  const [clicks, setClicks] = useState<{ readonly id: string; readonly count: number }>();
  if (clicks !== undefined && clicks.id !== selectedItem?.id) setClicks(undefined);
  const findRow = (id: string) => items.find((item) => item.id === id);
  const writeInChat = (id: string, threadId: string | null | undefined) => {
    setClicks({ id, count: (clicks?.count ?? 0) + 1 });
    if (typeof threadId === "string") return;
    window.requestAnimationFrame(() => chatBoxRef.current?.focus());
  };
  const pickItem: InboxPicking["onSelectItem"] = (id, options) => {
    picking.onSelectItem(id, options);
    if (options.markRead) writeInChat(id, findRow(id)?.threadParentId);
    else setClicks(undefined);
  };
  const clickSelected = (id: string) => {
    const row = findRow(id);
    const hasMovedOn = row !== undefined && row.threadParentId !== selectedItem?.threadParentId;
    const isShown = (row?.threadParentId ?? null) === openThreadId;
    const isUnreadThread = row?.unread === true && row.threadParentId !== undefined;
    const isDraft = row?.kind === "agent" || row?.draftId !== undefined;
    const isDraftHidden = isDraft && !isShown;
    if (isDraftHidden || ((hasMovedOn || isUnreadThread) && !isShown))
      pickItem(id, { markRead: true });
    else writeInChat(id, openThreadId);
  };
  return { chatBoxRef, clickCount: clicks?.count ?? 0, pickItem, clickSelected };
}
