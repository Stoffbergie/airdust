import * as Schema from "effect/Schema";

import { WrittenText } from "./written.ts";

/** Someone a mail goes to. */
export const OutboxPersonView = Schema.Struct({
  name: Schema.String,
  address: Schema.optional(Schema.String),
});
export type OutboxPersonView = typeof OutboxPersonView.Type;

/** A mail or chat message in the outbox. Only the page after coming back online shows sent ones. */
export const OutboxItemView = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["new-mail", "mail-reply", "agent-draft", "chat", "event"]),
  source: Schema.Literals(["mail", "teams", "slack", "whatsapp", "calendar"]),
  accountId: Schema.String,
  accountAddress: Schema.String,
  state: Schema.Literals(["waiting", "sending", "held", "failed", "uncertain", "sent"]),
  /** A code for what it waits for or what went wrong, or a sentence when a chat message failed. */
  reason: Schema.optional(Schema.String),
  /** Who gets it, or the name of the conversation it is for. */
  title: Schema.String,
  /** The connection that wrote it, when nobody approved it. */
  sentBy: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  text: Schema.String,
  /** How the text is formatted, when it is. */
  written: Schema.optional(WrittenText),
  people: Schema.Array(OutboxPersonView),
  fileNames: Schema.Array(Schema.String),
  /** True when only the person can tell whether it arrived, so it cannot be sent again. */
  canOnlyLook: Schema.optional(Schema.Boolean),
  /** Whether an event is in the calendar already, whatever became of its invites. */
  isInCalendar: Schema.optional(Schema.Boolean),
  /** Whether it changes an event that exists, and adds none. */
  isEventChange: Schema.optional(Schema.Boolean),
  /** Whether its text can be changed without taking it out of the outbox. */
  canChange: Schema.Boolean,
  writtenAt: Schema.Number,
  inboxId: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.String),
  parentId: Schema.optional(Schema.String),
});
export type OutboxItemView = typeof OutboxItemView.Type;
