import * as Schema from "effect/Schema";

import { AvatarTint } from "./inbox.ts";

/** A mail, chat message or note that is about the same thing as a meeting. */
export const RelatedItemView = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  /** When it came, or how much of a checklist is done. */
  detail: Schema.String,
  /** Who wrote it. Not set for a note. */
  author: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
    }),
  ),
  targetSection: Schema.Literals(["inbox", "chats", "calendar", "agents"]),
  targetId: Schema.String,
  channelId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
});
export type RelatedItemView = typeof RelatedItemView.Type;
