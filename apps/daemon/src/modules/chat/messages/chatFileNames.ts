/** What a recorded message is called, before the ending of its file. */
export const VOICE_MESSAGE = "Voice message";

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

/** What Slack calls a recording, which it is still stored as from before it got the same name. */
const OLD_SLACK_NAME = "audio_message";

/** Whether a stored file is a voice message that nobody named. */
export const IS_VOICE_MESSAGE_SQL = `(mime_type GLOB 'audio/*' AND (filename GLOB '${VOICE_MESSAGE}.*'
  OR filename GLOB '${OLD_SLACK_NAME}.*'))`;

/** The same names, or what is said in a voice message, for a message that is already stored. */
export function buildChatFileNamesSql(itemIdSql: string): string {
  const words = `(SELECT NULLIF(text, '') FROM voice_texts WHERE file_id = attachments.id)`;
  return `(SELECT group_concat(
      IIF(${IS_VOICE_MESSAGE_SQL}, COALESCE(${words}, '${VOICE_MESSAGE}'), filename), ', ')
    FROM attachments WHERE item_id = ${itemIdSql})`;
}
