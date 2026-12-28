import * as Schema from "effect/Schema";

import { ChatSourceId } from "./accounts.ts";
import { OutboxItemView } from "./outbox.ts";

/** A reply that was held, and what the other person wrote while it waited. */
export const HeldReplyView = Schema.Struct({
  reply: OutboxItemView,
  answer: Schema.Struct({
    sender: Schema.String,
    text: Schema.String,
    writtenAt: Schema.Number,
    files: Schema.Array(Schema.Struct({ name: Schema.String, sizeBytes: Schema.Number })),
  }),
});
export type HeldReplyView = typeof HeldReplyView.Type;

/** A conversation, mail or event that is new or has moved. */
export const AwayNewsView = Schema.Struct({
  /** Opens it: an inbox item, a conversation or an event. */
  id: Schema.String,
  kind: Schema.Literals(["inbox", "chat", "moved-event"]),
  source: Schema.Literals(["mail", ...ChatSourceId.literals, "calendar"]),
  accountId: Schema.String,
  title: Schema.String,
  text: Schema.String,
  /** How many messages are new. */
  count: Schema.Number,
  at: Schema.Number,
  /** When a moved event starts now. */
  startsAt: Schema.optional(Schema.Number),
});
export type AwayNewsView = typeof AwayNewsView.Type;

/** What happened since Airdust lost its connection and found it again. */
export const BackOnlineView = Schema.Struct({
  backAt: Schema.Number,
  held: Schema.Array(HeldReplyView),
  sent: Schema.Array(OutboxItemView),
  news: Schema.Array(AwayNewsView),
});
export type BackOnlineView = typeof BackOnlineView.Type;
