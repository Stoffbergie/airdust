import type { ChatListView, PlacedChat } from "./steadyChats.ts";

/** What the chat list showed when the reader went to another section. */
export interface LeftChatList {
  readonly chats: ReadonlyArray<PlacedChat>;
  readonly view: ChatListView;
  readonly scrollTop: number;
  /** How many times a chat had been opened by then. */
  readonly openCount: number;
}

let left: LeftChatList | null = null;

export function leaveChatList(list: LeftChatList): void {
  left = list;
}

/** Finds how the chat list was left, unless a chat was opened from elsewhere since. */
export function readLeftChatList(openCount: number): LeftChatList | null {
  return left?.openCount === openCount ? left : null;
}
