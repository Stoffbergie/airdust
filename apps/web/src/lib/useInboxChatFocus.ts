import { type RefObject, useRef, useState } from "react";

import type { InboxItem } from "./workspaceTypes.ts";

interface InboxPicking {
  readonly items: ReadonlyArray<InboxItem>;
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
  readonly writeInChat: (id: string) => void;
} {
  const { items, selectedItem, openThreadId } = picking;
  const chatBoxRef = useRef<HTMLDivElement>(null);
  const [clicks, setClicks] = useState<{ readonly id: string; readonly count: number }>();
  if (clicks !== undefined && clicks.id !== selectedItem?.id) setClicks(undefined);
  const findThread = (id: string) =>
    id === selectedItem?.id ? openThreadId : items.find((item) => item.id === id)?.threadParentId;
  const writeInChat = (id: string) => {
    setClicks({ id, count: (clicks?.count ?? 0) + 1 });
    if (typeof findThread(id) === "string") return;
    window.requestAnimationFrame(() => chatBoxRef.current?.focus());
  };
  return {
    chatBoxRef,
    clickCount: clicks?.count ?? 0,
    pickItem: (id, options) => {
      picking.onSelectItem(id, options);
      if (options.markRead) writeInChat(id);
      else setClicks(undefined);
    },
    writeInChat,
  };
}
