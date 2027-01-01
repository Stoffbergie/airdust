/** SQL that is true for a chat `c` whose topic is the text Teams lists it with: its last message. */
export const IS_TOPIC_LAST_MESSAGE_SQL = `(c.kind = 'dm' AND c.source = 'teams')`;

/** Tells the same of a conversation that was read. */
export function isTopicLastMessage(chat: {
  readonly kind: string;
  readonly source: string;
}): boolean {
  return chat.kind === "dm" && chat.source === "teams";
}
