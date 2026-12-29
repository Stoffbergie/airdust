import * as Schema from "effect/Schema";

/** A program on this Mac that can suggest a reply, under the account the person has with it. */
export const ReplyWriterId = Schema.Literals(["claude", "codex"]);
export type ReplyWriterId = typeof ReplyWriterId.Type;

export const ReplyWriterChoice = Schema.Literals(["off", "claude", "codex"]);
export type ReplyWriterChoice = typeof ReplyWriterChoice.Type;

export const ReplyWritersView = Schema.Struct({
  chosen: ReplyWriterChoice,
  /** Only those that are installed. */
  found: Schema.Array(Schema.Struct({ id: ReplyWriterId, isSignedIn: Schema.Boolean })),
});
export type ReplyWritersView = typeof ReplyWritersView.Type;

export const SuggestedReplyView = Schema.Struct({
  /** The message it answers. */
  answersId: Schema.String,
  text: Schema.String,
});
export type SuggestedReplyView = typeof SuggestedReplyView.Type;
