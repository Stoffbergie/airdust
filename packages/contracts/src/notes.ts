import * as Schema from "effect/Schema";

import { ChatSourceId } from "./accounts.ts";

/** Words that look the same. */
export const NoteSpan = Schema.Struct({
  text: Schema.String,
  bold: Schema.optional(Schema.Boolean),
  italic: Schema.optional(Schema.Boolean),
  underline: Schema.optional(Schema.Boolean),
  strike: Schema.optional(Schema.Boolean),
  highlight: Schema.optional(Schema.Boolean),
  href: Schema.optional(Schema.String),
});
export type NoteSpan = typeof NoteSpan.Type;

/** A picture or other file inside a note. */
export const NoteFile = Schema.Struct({ id: Schema.String, name: Schema.String });
export type NoteFile = typeof NoteFile.Type;

export const NoteBlockKind = Schema.Literals([
  "heading",
  "subheading",
  "text",
  "check",
  "bullet",
  "number",
  "quote",
  "code",
  "table",
  "picture",
  "file",
]);
export type NoteBlockKind = typeof NoteBlockKind.Type;

/** How many steps a line can be moved to the right at most. */
export const DEEPEST_NOTE_INDENT = 8;

/** One line of a note. Its id stays the same while the line is edited or moved. */
export const NoteBlock = Schema.Struct({
  id: Schema.String,
  kind: NoteBlockKind,
  spans: Schema.Array(NoteSpan),
  isDone: Schema.optional(Schema.Boolean),
  indent: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: DEEPEST_NOTE_INDENT })),
  ),
  /** The cells of a table, row by row. */
  rows: Schema.optional(Schema.Array(Schema.Array(Schema.Array(NoteSpan)))),
  file: Schema.optional(NoteFile),
});
export type NoteBlock = typeof NoteBlock.Type;

/** Tells whether something that came from outside, such as the clipboard, is lines of a note. */
export const isNoteBlocks = Schema.is(Schema.Array(NoteBlock));

/** A note as it is opened. `isMissing` means Apple Notes has not saved its text on this Mac yet. */
export const NoteDocument = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  blocks: Schema.Array(NoteBlock),
  isMissing: Schema.optional(Schema.Boolean),
  /** Counts the saves of a note made in Airdust. An Apple note has none, as it is only read. */
  revision: Schema.optional(Schema.Number),
  /** The save this text came from, by which a window knows text of its own. */
  saveId: Schema.optional(Schema.String),
});
export type NoteDocument = typeof NoteDocument.Type;

/** Answer to saving a note. With a `conflict` nothing was saved, as another window was first. */
export const NoteSaveResult = Schema.Struct({
  revision: Schema.Number,
  conflict: Schema.optional(NoteDocument),
});
export type NoteSaveResult = typeof NoteSaveResult.Type;

/** A mail, chat or event that a note can link to, with what is needed to open it. */
export const NoteLinkTarget = Schema.Struct({
  source: Schema.Literals(["mail", ...ChatSourceId.literals, "calendar"]),
  name: Schema.String,
  /** Who a mail is from, or when an event starts. */
  hint: Schema.String,
  /** The mail, chat message or event. A chat as a whole has none. */
  targetId: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
});
export type NoteLinkTarget = typeof NoteLinkTarget.Type;
