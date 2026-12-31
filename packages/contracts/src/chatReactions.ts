import * as Schema from "effect/Schema";

import { AvatarTint } from "./inbox.ts";

/** Reaction pill count on a chat message. */
export const ChatReactionView = Schema.Struct({
  emoji: Schema.String,
  key: Schema.optional(Schema.String),
  count: Schema.Number,
  meReacted: Schema.Boolean,
  /** Ids of others who reacted, as far as they are known. */
  by: Schema.optional(Schema.Array(Schema.String)),
  /** When each of them reacted, by their id, and under "self" the person. Only Teams tells. */
  times: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
});
export type ChatReactionView = typeof ChatReactionView.Type;

/** Who gave a message one reaction. */
export const ChatReactorsView = Schema.Struct({
  people: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
      /** As `09:44`, `yesterday` or `23 Dec`, when that is known. */
      reactedAt: Schema.optional(Schema.String),
    }),
  ),
  /** How many more there are whose names are not known. */
  unnamed: Schema.Number,
});
export type ChatReactorsView = typeof ChatReactorsView.Type;
