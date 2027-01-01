import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { IS_VOICE_MESSAGE_SQL } from "../../chat/messages/chatFileNames.ts";
import { CHAT_SOURCES_SQL } from "../../chat/store/chatSourcesSql.ts";
import { refreshChatInboxRow } from "../../inbox/chatInboxProjection.ts";

/** A voice message by its message and its place in it. */
export interface VoiceFile {
  readonly itemId: string;
  readonly partId: string;
}

/** Finds the newest voice message from after a moment that was not written out. */
export function findUnwrittenVoice(
  db: DatabaseSync,
  { fromMs, skippedIds }: { readonly fromMs: number; readonly skippedIds: ReadonlyArray<string> },
): VoiceFile | undefined {
  return sqlGet<VoiceFile>(
    db,
    `SELECT a.item_id AS itemId, a.id AS partId
     FROM (SELECT * FROM attachments WHERE mime_type GLOB 'audio/*' AND created_at > ?
             AND is_downloaded = 1 AND ${IS_VOICE_MESSAGE_SQL}) a
     JOIN accounts acc ON acc.id = a.account_id AND acc.enabled = 1
     JOIN containers c ON c.id = a.container_id AND c.is_included = 1
     WHERE a.source IN (${CHAT_SOURCES_SQL})
       AND NOT EXISTS (SELECT 1 FROM voice_texts v WHERE v.file_id = a.id)
       AND a.id NOT IN (SELECT value FROM json_each(?))
     ORDER BY a.created_at DESC LIMIT 1`,
    fromMs,
    JSON.stringify(skippedIds),
  );
}

/** Whether a voice message was written out already, also when it had no clear words. */
export function isVoiceWritten(db: DatabaseSync, { partId }: VoiceFile): boolean {
  return sqlGet(db, `SELECT 1 FROM voice_texts WHERE file_id = ?`, partId) !== undefined;
}

/** Keeps the words of a voice message, or that it has none, unless it was deleted meanwhile. */
export function saveVoiceText(store: StoreDb, { itemId, partId }: VoiceFile, text: string): void {
  store.transaction(() => {
    const saved = store.db
      .prepare(
        `INSERT OR REPLACE INTO voice_texts(file_id, item_id, text)
         SELECT id, item_id, ? FROM attachments WHERE id = ? AND item_id = ?`,
      )
      .run(text, partId, itemId);
    if (Number(saved.changes) === 0 || text === "") return;
    store.db
      .prepare(
        `INSERT OR IGNORE INTO search_reindex_queue(item_rowid) SELECT rowid FROM items WHERE id = ?`,
      )
      .run(itemId);
    const item = sqlGet<{ readonly container_id: string }>(
      store.db,
      `SELECT container_id FROM items WHERE id = ?`,
      itemId,
    );
    if (item !== undefined) refreshChatInboxRow(store, item.container_id);
  });
  store.bumpRevision();
}

/** Drops the words of voice messages that are gone. */
export function dropLeftVoiceTexts(db: DatabaseSync): void {
  db.exec(
    `DELETE FROM voice_texts WHERE NOT EXISTS (SELECT 1 FROM attachments a WHERE a.id = file_id)`,
  );
}
