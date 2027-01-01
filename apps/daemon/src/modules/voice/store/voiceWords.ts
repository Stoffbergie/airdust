import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../store/queryRows.ts";
import { chatBodyToSearchText } from "../../chat/messages/chatBody.ts";
import type { ParsedChatFile, ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import { hideDeletedWords } from "../../chat/store/messages/chatQuotes.ts";

/** The words said in the voice messages of a chat message. */
function readVoiceWords(db: DatabaseSync, itemId: string): string {
  return sqlAll<{ readonly text: string }>(
    db,
    `SELECT text FROM voice_texts WHERE item_id = ? AND text != '' ORDER BY file_id`,
    itemId,
  )
    .map(({ text }) => text)
    .join("\n");
}

/** Drops the files a message had, and what was said in those it has no more. */
export function dropMessageFiles(
  db: DatabaseSync,
  itemId: string,
  files: ReadonlyArray<ParsedChatFile>,
): void {
  const dropped = db.prepare(`DELETE FROM attachments WHERE item_id = ?`).run(itemId);
  if (Number(dropped.changes) === 0) return;
  const keptIds = files.map(({ externalId }) => `${itemId}:${externalId}`);
  db.prepare(
    `DELETE FROM voice_texts
     WHERE item_id = ? AND file_id NOT IN (SELECT value FROM json_each(?))`,
  ).run(itemId, JSON.stringify(keptIds));
}

/** The words search finds a chat message by, with what is said in its voice messages. */
export function readChatSearchText(
  db: DatabaseSync,
  { itemId, containerId }: { readonly itemId: string; readonly containerId: string },
  { blocks, files }: Pick<ParsedChatMessage, "blocks"> & Partial<Pick<ParsedChatMessage, "files">>,
): string {
  const text = chatBodyToSearchText(hideDeletedWords(db, containerId, blocks));
  return files?.length === 0 ? text : `${text}\n${readVoiceWords(db, itemId)}`.trimEnd();
}
