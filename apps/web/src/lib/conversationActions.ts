import type { ConversationActions } from "../components/ConversationPane.tsx";
import { canStartChats } from "./newChatDirectory.ts";
import type { useAirdustWorkspace } from "./useAirdustWorkspace.ts";

/** What can be done in a conversation, wherever it is shown. */
export function describeConversationActions(
  ws: ReturnType<typeof useAirdustWorkspace>,
): ConversationActions {
  return {
    allowSend: ws.snapshot?.allowSend ?? false,
    revision: ws.revision,
    onSendChatMessage: ws.stageChatMessage,
    onToggleReaction: ws.toggleChatReaction,
    onOpenSearch: () => ws.setActiveModal("command-palette"),
    onEnableSend: () => void ws.setSafetyMode({ allowSend: true }),
    onOpenMessage: (channelId, { messageId, threadParentId }) =>
      ws.navigateTo("chats", messageId, channelId, threadParentId ?? undefined),
    onStartChat: canStartChats(ws) ? ws.openNewChat : undefined,
    onOpenCalendarEvent: (eventId) => ws.navigateTo("calendar", eventId),
  };
}
