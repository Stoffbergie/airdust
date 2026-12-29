import * as Schema from "effect/Schema";

/** What a link in a message leads to, as Teams or Slack describes it. */
export const ChatLinkView = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  host: Schema.String,
  /** Names its picture among the files of the message. */
  pictureId: Schema.optional(Schema.String),
});
export type ChatLinkView = typeof ChatLinkView.Type;

/** A button a business put under its WhatsApp message. */
export const ChatButtonView = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("reply"), label: Schema.String }),
  Schema.Struct({
    kind: Schema.Literals(["link", "call"]),
    label: Schema.String,
    /** The web address, or the number to call. */
    target: Schema.String,
  }),
]);
export type ChatButtonView = typeof ChatButtonView.Type;
