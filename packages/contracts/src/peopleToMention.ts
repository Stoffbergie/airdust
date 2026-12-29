import type { ChannelMemberView } from "./chat.ts";

/** Somebody a message can name. The id is theirs in Teams or Slack. */
export type ChatPersonToMention = Pick<
  ChannelMemberView,
  "id" | "name" | "initials" | "tint" | "avatarUrl"
>;

/** Whom a message can name: who is in its chat or gets the mail, and others in the same account. */
export interface PeopleToMentionView {
  /** False until it is known who is in the chat. */
  readonly isRead: boolean;
  readonly here: ReadonlyArray<ChatPersonToMention>;
  readonly others: ReadonlyArray<ChatPersonToMention>;
}
