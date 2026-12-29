import { describeConversationActions } from "../lib/conversationActions.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { ChatStreamView } from "./ChatStreamView.tsx";

/** The chat that was opened from the search, a link or a new message. */
export function ChatsSection({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  return (
    <ChatStreamView
      channels={ws.channels}
      directMessages={ws.directMessages}
      openCount={ws.chatOpenCount}
      isForWriting={ws.isChatForWriting}
      conversation={ws.conversation}
      conversationActions={describeConversationActions(ws)}
      inboxItem={ws.findChatRow(ws.conversation.channelId)}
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
      onSelectChannel={(id) => {
        ws.setActiveChannelId(id);
        ws.setActiveThreadParentId(null);
      }}
    />
  );
}
