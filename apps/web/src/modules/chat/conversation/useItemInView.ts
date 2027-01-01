import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView, ItemInView } from "@airdust/contracts";

import type { NavSection } from "../../../workspace/workspaceTypes.ts";
import { opensChat } from "../../writing/drafts/chatDrafts.ts";

function report(item: ItemInView): void {
  void callDaemonRpc("notifications.setInView", { ...item }).catch(() => undefined);
}

/** Says what is open while the window is in front, so that nothing notifies about it. */
export function useItemInView(
  isReady: boolean,
  shown: {
    readonly section: NavSection;
    /** Something else, such as a new message, is in front of it. */
    readonly isPaused: boolean;
    readonly selectedInboxItem: InboxItemView | null;
    readonly channelId: string;
    readonly threadParentId: string | null;
    /** A thread or the details lie over the messages of the chat. */
    readonly isTimelineHidden: boolean;
  },
): void {
  const { section, selectedInboxItem: inboxItem, isTimelineHidden } = shown;
  const showsChat = section === "chats" || (section === "inbox" && opensChat(inboxItem));
  const isChat = showsChat && !shown.isPaused;
  const isRow = !showsChat || inboxItem?.kind === "agent";
  const showsItem = section === "inbox" && isRow && !shown.isPaused;
  const inboxId = showsItem ? inboxItem?.id : undefined;
  const channelId = isChat ? shown.channelId : undefined;
  const threadParentId = (isChat ? shown.threadParentId : null) ?? undefined;
  useEffect(() => {
    if (!isReady) return;
    const inView = { inboxId, channelId, threadParentId, isTimelineHidden };
    const tell = () => report(document.hasFocus() ? inView : {});
    tell();
    window.addEventListener("focus", tell);
    window.addEventListener("blur", tell);
    return () => {
      window.removeEventListener("focus", tell);
      window.removeEventListener("blur", tell);
    };
  }, [isReady, inboxId, channelId, threadParentId, isTimelineHidden]);
}
