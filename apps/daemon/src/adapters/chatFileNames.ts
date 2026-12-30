const VOICE_MESSAGE = "Voice message";

function nameChatFile({ name, mimeType }: { readonly name: string; readonly mimeType: string }) {
  const isVoiceMessage = mimeType.startsWith("audio/") && name.startsWith(`${VOICE_MESSAGE}.`);
  return isVoiceMessage ? VOICE_MESSAGE : name;
}

/** Names the files of a message where only one line fits. */
export function listChatFileNames(
  files: ReadonlyArray<{ readonly name: string; readonly mimeType: string }>,
): string {
  return files.map(nameChatFile).join(", ");
}

/** Whether a stored file is a voice message that nobody named. */
export const IS_VOICE_MESSAGE_SQL = `(mime_type GLOB 'audio/*' AND filename GLOB '${VOICE_MESSAGE}.*')`;

/** The same names, for a message that is already stored. */
export function buildChatFileNamesSql(itemIdSql: string): string {
  return `(SELECT group_concat(IIF(${IS_VOICE_MESSAGE_SQL}, '${VOICE_MESSAGE}', filename), ', ')
    FROM attachments WHERE item_id = ${itemIdSql})`;
}
