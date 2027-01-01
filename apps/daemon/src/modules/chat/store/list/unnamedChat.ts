/** What a chat is called as long as nobody in it has a known name. */
export const UNNAMED_CHAT = { direct: "Direct message", group: "Group chat" } as const;

/** Whether a chat still goes by its placeholder, which has no initials like a person has. */
export function isUnnamedChat(name: string): boolean {
  return name === UNNAMED_CHAT.direct || name === UNNAMED_CHAT.group;
}

/** What the chat someone has with themselves is called. */
export function nameChatWithSelf(ownName: string): string {
  return `${ownName} (you)`;
}
