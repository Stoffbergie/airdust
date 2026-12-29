import * as Schema from "effect/Schema";

import { ChatSourceId } from "./accounts.ts";
import { AvatarTint, ChatPresence } from "./inbox.ts";

/** One account through which a person can be reached in a chat. */
export const NewChatTargetOption = Schema.Struct({
  accountId: Schema.String,
  source: ChatSourceId,
  workspaceName: Schema.String,
  personId: Schema.optional(Schema.String),
  dmId: Schema.optional(Schema.String),
  /** When the last message in the chat with only them was written, or 0. */
  lastAtMs: Schema.Number,
});
export type NewChatTargetOption = typeof NewChatTargetOption.Type;

/** A person shown in the New chat picker, merged across accounts when reachable on more than one. */
export const NewChatPersonOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.optional(Schema.String),
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  presence: ChatPresence,
  targets: Schema.Array(NewChatTargetOption),
});
export type NewChatPersonOption = typeof NewChatPersonOption.Type;

/** A channel or group chat shown or matched in the New chat picker. */
export const NewChatChannelOption = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  source: ChatSourceId,
  workspaceName: Schema.String,
  name: Schema.String,
  isGroup: Schema.Boolean,
  memberCount: Schema.Number,
  memberPersonIds: Schema.Array(Schema.String),
  /** When the last message was written, or 0. */
  lastAtMs: Schema.Number,
});
export type NewChatChannelOption = typeof NewChatChannelOption.Type;

/** Somebody I wrote mail to, and when I last did. */
export const MailedPerson = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  lastAtMs: Schema.Number,
});
export type MailedPerson = typeof MailedPerson.Type;

/** Directory of people and channels offered in the New chat picker. */
export const NewChatDirectoryView = Schema.Struct({
  people: Schema.Array(NewChatPersonOption),
  channels: Schema.Array(NewChatChannelOption),
  mailed: Schema.Array(MailedPerson),
});
export type NewChatDirectoryView = typeof NewChatDirectoryView.Type;
