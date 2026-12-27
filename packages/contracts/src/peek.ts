import * as Schema from "effect/Schema";

import { ChatMessageView } from "./chat.ts";
import { EventClashView } from "./clash.ts";

const PeekImage = Schema.Struct({
  itemId: Schema.String,
  partId: Schema.String,
  isDownloaded: Schema.Boolean,
  hasPreview: Schema.optional(Schema.Boolean),
});

const PeekFile = Schema.Struct({
  name: Schema.String,
  sizeLabel: Schema.optional(Schema.String),
  image: Schema.optional(PeekImage),
});

/** A stretch of the day of an invite, on the clock of the reader. */
const PeekSpan = Schema.Struct({
  startHour: Schema.Number,
  durationMinutes: Schema.Number,
});

/** What a row of the inbox says when the pointer rests on it. */
export const HoverPeekView = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("mail"),
    title: Schema.String,
    text: Schema.String,
    file: Schema.optional(PeekFile),
  }),
  Schema.Struct({
    kind: Schema.Literal("channel"),
    /** The last few of the chat or thread, the newest last. */
    messages: Schema.Array(ChatMessageView),
  }),
  Schema.Struct({
    kind: Schema.Literal("agent"),
    text: Schema.String,
    recipients: Schema.Array(Schema.String),
    /** Claims without a source, which hold back the approval. */
    openClaimCount: Schema.Number,
    /** Set when approval is blocked even without open claims. */
    blockedReason: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("reminder"),
    title: Schema.String,
    listName: Schema.String,
    note: Schema.String,
    /** Such as `Due tomorrow, 09:00`. Not set without a date. */
    dueLabel: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("calendar"),
    title: Schema.String,
    timeRange: Schema.String,
    isDeclined: Schema.Boolean,
    /** Not set for a whole day, which has no place on the hours. */
    span: Schema.optional(PeekSpan),
    clash: Schema.optional(EventClashView),
    clashSpan: Schema.optional(PeekSpan),
    freeSlot: Schema.optional(PeekSpan),
  }),
]);
export type HoverPeekView = typeof HoverPeekView.Type;
