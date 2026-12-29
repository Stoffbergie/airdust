import { describeConversationActions } from "../lib/conversationActions.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { ChatStreamView } from "./ChatStreamView.tsx";

/** Every chat, with the one that is open. */
export function ChatsSection({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const { channelId } = ws.conversation;
  return (
    <ChatStreamView
      channels={ws.channels}
      directMessages={ws.directMessages}
      accounts={ws.accounts}
      openCount={ws.chatOpenCount}
      messageBoxRef={ws.chatBoxRef}
      conversation={ws.conversation}
      conversationActions={describeConversationActions(ws)}
      inboxItem={ws.inboxItems.find(
        (item) => item.kind === "channel" && item.channelId === channelId,
      )}
      triage={{
        onSettle: ws.settleItem,
        onRestoreToInbox: ws.restoreToInbox,
        onOpenSnoozeFor: (id) => {
          ws.setSnoozeTargetId(id);
          ws.setActiveModal("snooze");
        },
        onToggleFlag: ws.toggleFlag,
        onSetUnread: ws.setUnread,
        onArchive: ws.archiveItem,
        onDelete: ws.deleteItem,
      }}
      shortcutsDisabled={ws.activeModal !== null || ws.setupStep !== null}
      onSelectChannel={(id, withUnreadThread) => {
        ws.setActiveChannelId(id);
        const chat = ws.directMessages.find((directMessage) => directMessage.id === id);
        const unreadThreadId = withUnreadThread ? chat?.unreadThreadId : undefined;
        const isOpen = id === ws.conversation.channelId;
        const keepsThread = isOpen && withUnreadThread && !ws.conversation.isThreadPicked;
        if (keepsThread && unreadThreadId === undefined) return;
        ws.setActiveThreadParentId(unreadThreadId ?? null, { isPicked: false });
      }}
      isPicking={ws.activeModal === "new-chat"}
      newChatPerson={ws.newChatPerson}
      onChangePicking={(isPicking) => ws.setActiveModal(isPicking ? "new-chat" : null)}
      onRefreshSnapshot={ws.refreshSnapshot}
      onOpenSources={(source) => ws.openSettings(source)}
    />
  );
}
