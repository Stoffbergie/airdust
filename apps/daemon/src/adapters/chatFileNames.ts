/** What a voice message is called as a file when nobody named it. */
const VOICE_FILE_NAME = /^(Voice message)\.\w+$/;

/** Names the files of a message where only one line fits. */
export function listChatFileNames(files: ReadonlyArray<{ readonly name: string }>): string {
  return files.map(({ name }) => name.replace(VOICE_FILE_NAME, "$1")).join(", ");
}

/** The same names, for a message that is already stored. */
export function buildChatFileNamesSql(itemIdSql: string): string {
  return `(SELECT group_concat(
      CASE WHEN filename GLOB 'Voice message.*' THEN 'Voice message' ELSE filename END, ', ')
    FROM attachments WHERE item_id = ${itemIdSql})`;
}
