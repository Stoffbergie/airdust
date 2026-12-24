import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

const ACCENTS = /[\u0300-\u036f]/g;

function foldText(text: string): string {
  return text.normalize("NFD").replace(ACCENTS, "").toLowerCase();
}

/** Finds chats by any words of their name and of the team or workspace they are in. */
export function findChats<Chat extends ChatChannel | DirectMessageThread>(
  chats: ReadonlyArray<Chat>,
  query: string,
): ReadonlyArray<Chat> {
  const words = foldText(query).split(/\s+/);
  return chats.filter((chat) => {
    const text = foldText(`${chat.name} ${chat.workspaceName}`);
    return !chat.isRepeated && words.every((word) => text.includes(word));
  });
}
