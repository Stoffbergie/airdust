/** Names that Airdust gives files which have none of their own, before their ending. */
const UNNAMED_FILE = /^(Photo|Video|GIF|Sticker|Voice message)\.(jpe?g|png|webp|gif|mp4|ogg|m4a)$/;

/** Says what a message without words is, by the names of its files, where it is quoted. */
export function nameWordlessMessage(fileNames: ReadonlyArray<string>): string {
  const names = fileNames.map((name) => name.replace(UNNAMED_FILE, "$1"));
  return names.join(", ") || "Message";
}
