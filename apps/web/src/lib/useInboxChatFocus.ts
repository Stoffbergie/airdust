import { type RefObject, useRef } from "react";

import type { InboxItem } from "./workspaceTypes.ts";

interface InboxPicking {
  readonly items: ReadonlyArray<InboxItem>;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
}

/**
 * Puts the cursor in the message box when a chat is clicked in the Inbox, and leaves it in the list
 * while the keys go through it. A row of a thread is left alone: what is written there goes into
 * the thread, not into the chat this box belongs to.
 */
export function useInboxChatFocus(picking: InboxPicking): {
  readonly chatBoxRef: RefObject<HTMLDivElement | null>;
  readonly pickItem: InboxPicking["onSelectItem"];
  readonly writeInChat: (id: string) => void;
} {
  const chatBoxRef = useRef<HTMLDivElement>(null);
  const writeInChat = (id: string) => {
    const clicked = picking.items.find((item) => item.id === id);
    if (clicked?.threadParentId !== undefined) return;
    window.requestAnimationFrame(() => chatBoxRef.current?.focus());
  };
  return {
    chatBoxRef,
    pickItem: (id, options) => {
      picking.onSelectItem(id, options);
      if (options.markRead) writeInChat(id);
    },
    writeInChat,
  };
}
