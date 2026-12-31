import type { ChannelMemberView } from "./chat.ts";

/** Somebody a message can name. The id is theirs in Teams or Slack. */
export interface ChatPersonToMention extends Pick<
  ChannelMemberView,
  "id" | "name" | "initials" | "tint" | "avatarUrl"
> {
  readonly email?: string | undefined;
  /** Whom it reaches, when that is everyone and not somebody. */
  readonly reach?: string | undefined;
}

/** Whom a message can name: who is in its chat or gets the mail, and others in the same account. */
export interface PeopleToMentionView {
  /** False until it is known who is in the chat. */
  readonly isRead: boolean;
  /** False when only some of those in the chat are known, so that others can be in it too. */
  readonly isComplete: boolean;
  readonly here: ReadonlyArray<ChatPersonToMention>;
  /** Groups that can be named together, such as `@design-team` in a Slack channel. */
  readonly groups: ReadonlyArray<ChatPersonToMention>;
  /** What reaches everyone in the chat, such as `@here` in Slack. */
  readonly everyone: ReadonlyArray<ChatPersonToMention>;
  readonly others: ReadonlyArray<ChatPersonToMention>;
}
