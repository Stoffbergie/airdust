import type { SearchResultView } from "@airdust/contracts";

import type { SearchResultRow } from "./searchRows.ts";

function toChatRow(message: SearchResultView, chatId: string): SearchResultRow {
  const { source, accountId, title, isInChannel } = message;
  return {
    kind: "result",
    key: `chat:${chatId}`,
    result: { id: chatId, kind: "chat", source, accountId, title, note: "", isInChannel, chatId },
  };
}

/**
 * Puts each message under its chat, which is added when it was not found itself. Enter still runs
 * what was found first, so it passes over a chat that is only above a message for being its chat.
 */
export function putUnderChats(rows: ReadonlyArray<SearchResultRow>): Array<SearchResultRow> {
  const byChat = Map.groupBy(rows, ({ key, result }) => result.shownChatId ?? result.chatId ?? key);
  return Array.from(byChat, ([chatId, ofChat]) => {
    const messages = ofChat.filter(({ result }) => result.targetId !== undefined);
    const [firstMessage] = messages;
    if (firstMessage === undefined) return ofChat;
    const found = ofChat.find(({ result }) => result.targetId === undefined);
    const chat = {
      ...(found ?? toChatRow(firstMessage.result, chatId)),
      isPassedOver: ofChat[0] !== found,
    };
    const underChat = messages.map((row, index) => ({
      ...row,
      underChat: index === 0 ? ("first" as const) : ("later" as const),
    }));
    return [chat, ...underChat];
  }).flat();
}
