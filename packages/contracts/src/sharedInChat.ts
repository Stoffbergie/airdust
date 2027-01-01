import * as Schema from "effect/Schema";

import { AttachmentView } from "./inbox.ts";

/** A file of a conversation, with the message it came with. */
export const SharedFileView = Schema.Struct({
  ...AttachmentView.fields,
  messageId: Schema.String,
  /** The thread the message is in, when it is a reply. */
  parentId: Schema.optional(Schema.String),
  /** Who sent it and when, such as `Thabo, 09:39`. */
  sent: Schema.String,
  /** Who that is, as in `ChatMessageView`. */
  authorId: Schema.optional(Schema.String),
});
export type SharedFileView = typeof SharedFileView.Type;

/**
 * What was sent in a conversation besides words and links, the latest first and at most 200 of
 * each.
 */
export interface SharedFilesView {
  readonly photos: ReadonlyArray<SharedFileView>;
  readonly files: ReadonlyArray<SharedFileView>;
}

/** A web address that was sent in a conversation. */
export const SharedLinkView = Schema.Struct({
  url: Schema.String,
  /** What the page is called, or the words that opened it. Absent for a bare address. */
  title: Schema.optional(Schema.String),
  /** Who sent it last and when, such as `Thabo, 09:39`. */
  sent: Schema.String,
  /** Who that is, as in `ChatMessageView`. */
  authorId: Schema.optional(Schema.String),
});
export type SharedLinkView = typeof SharedLinkView.Type;
