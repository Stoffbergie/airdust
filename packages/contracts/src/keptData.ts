import * as Schema from "effect/Schema";

/** How far back chats stay on this Mac. Older ones are read from Teams or Slack when asked for. */
export const KeepRange = Schema.Literals(["month", "quarter", "year", "everything"]);
export type KeepRange = typeof KeepRange.Type;

/** What is kept on this Mac to read without a connection, and how much room it takes. */
export const KeptDataView = Schema.Struct({
  range: KeepRange,
  keepChats: Schema.Boolean,
  keepFiles: Schema.Boolean,
  /** Null when Apple Mail's folder cannot be read (e.g. without Full Disk Access). */
  mailBytes: Schema.NullOr(Schema.Number),
  chatBytes: Schema.Number,
  fileBytes: Schema.Number,
  /** Apple Mail owns its own files, so Airdust shows their size as read-only. */
  mailReadOnly: Schema.Boolean,
});
export type KeptDataView = typeof KeptDataView.Type;
