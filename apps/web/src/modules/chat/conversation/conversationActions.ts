import type { useAirdustWorkspace } from "../../../workspace/useAirdustWorkspace.ts";
import { canStartChats } from "../../accounts/chatAccounts.ts";
import type { ConversationActions } from "./ConversationPane.tsx";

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
    onStartChat: canStartChats(ws) ? (person) => ws.openCompose(undefined, { person }) : undefined,
    onOpenCalendarEvent: (eventId) => ws.navigateTo("calendar", eventId),
  };
}
