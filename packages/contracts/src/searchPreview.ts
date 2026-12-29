import * as Schema from "effect/Schema";

import { ChatMessageView, ChatPersonView } from "./chat.ts";
import { AvatarTint } from "./inbox.ts";

/** What the search window shows of a result beside the list, before it is opened. */
export const SearchPreviewView = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("chat"),
    /** The last few of the chat, or those around the one that was found. */
    messages: Schema.Array(ChatMessageView),
    foundId: Schema.optional(Schema.String),
    /** Set when a person was found. */
    person: Schema.optional(ChatPersonView),
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    /** Who wrote a mail. */
    writer: Schema.optional(
      Schema.Struct({
        name: Schema.String,
        email: Schema.String,
        initials: Schema.String,
        tint: AvatarTint,
        avatarUrl: Schema.optional(Schema.String),
      }),
    ),
    /** Short facts under the title, such as when and where an event is. */
    facts: Schema.Array(Schema.String),
    paragraphs: Schema.Array(Schema.String),
  }),
]);
export type SearchPreviewView = typeof SearchPreviewView.Type;
