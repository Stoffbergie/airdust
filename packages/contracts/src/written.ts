import * as Schema from "effect/Schema";

/** Run of written text sharing one style. */
export const WrittenSpan = Schema.Struct({
  text: Schema.String,
  bold: Schema.optional(Schema.Boolean),
  italic: Schema.optional(Schema.Boolean),
  underline: Schema.optional(Schema.Boolean),
  href: Schema.optional(Schema.String),
  /**
   * The person this text names: their id in Teams or Slack, or their address in a mail. It is
   * `here`, `channel` or `everyone` when it reaches everyone in the chat.
   */
  mentionId: Schema.optional(Schema.String),
  /** The name of a workspace's own emoji. The text says it the way Slack does, as `:name:`. */
  emoji: Schema.optional(Schema.String),
  /** The picture that stands here, by the id of the attached file. Such a span has no text. */
  fileId: Schema.optional(Schema.String),
});
export type WrittenSpan = typeof WrittenSpan.Type;

/** One line of a message, or one entry of a list. */
export const WrittenLine = Schema.Struct({
  kind: Schema.Literals(["text", "item", "number", "quote"]),
  /** What an entry of a numbered list counts as. */
  number: Schema.optional(Schema.Number),
  spans: Schema.Array(WrittenSpan),
});
export type WrittenLine = typeof WrittenLine.Type;

/** A message as it was written, before it is put in the format of the app that sends it. */
export const WrittenText = Schema.Array(WrittenLine);
export type WrittenText = typeof WrittenText.Type;
