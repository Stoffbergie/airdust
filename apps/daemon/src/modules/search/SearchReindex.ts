import type { DatabaseSync } from "node:sqlite";

import type { ChatBodyBlock } from "@airdust/contracts";

import { htmlToParagraphs } from "../../formats/htmlText.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { indexAccountFtsItem, resetLastInsertRowid } from "../../store/StoreFtsHelpers.ts";
import { getMailReader } from "../appModules.ts";
import { decodeMessageBody } from "../chat/store/messages/storedMessageBody.ts";
import { readChatSearchText } from "../voice/store/voiceWords.ts";

const ITEMS_PER_PASS = 200;
const NOT_IN_MAIL_FILE = `q.item_rowid NOT IN (SELECT rowid FROM items WHERE body_ref IS NOT NULL)`;

interface QueuedItemRow {
  readonly id: string;
  readonly container_id: string;
  readonly rowid: number;
  readonly account_id: string;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly subject: string;
  readonly snippet: string;
  readonly body_ref: string | null;
  readonly global_key: string;
  readonly rich_codec: number | null;
  readonly rich_ir_blob: Uint8Array | null;
}

function readStoredBody(db: DatabaseSync, row: QueuedItemRow): string | undefined {
  if (row.body_ref !== null) {
    const parsed = getMailReader().messages.readFile(row.body_ref, row.global_key);
    if (parsed === undefined) return undefined;
    if (parsed.textBody.length > 0) return parsed.textBody;
    return htmlToParagraphs(parsed.htmlBody).join("\n\n") || row.snippet;
  }
  if (row.rich_codec === null || row.rich_ir_blob === null) return row.snippet;
  const stored = decodeMessageBody(row.rich_codec, row.rich_ir_blob, row.snippet) as {
    readonly text?: string;
    readonly blocks?: ReadonlyArray<ChatBodyBlock>;
  };
  if (stored.blocks !== undefined) {
    const message = { itemId: row.id, containerId: row.container_id };
    return readChatSearchText(db, message, { blocks: stored.blocks });
  }
  return stored.text ?? row.snippet;
}

/** An item that cannot be read keeps the entry it has, so it never holds up the others. */
function tryReadStoredBody(db: DatabaseSync, row: QueuedItemRow): string | undefined {
  try {
    return readStoredBody(db, row);
  } catch {
    return undefined;
  }
}

/** Whether items wait to be found in a search. */
export function hasItemsToReindex(store: StoreDb): boolean {
  return sqlGet(store.db, `SELECT 1 FROM search_reindex_queue LIMIT 1`) !== undefined;
}

/**
 * Rebuilds the search entries of a few queued items, newest first, so upgrades never block. Items
 * whose text is in Apple Mail's files stay queued until those can be read.
 */
export function reindexQueuedItems(
  store: StoreDb,
  options: { readonly canReadMailFiles: boolean },
): void {
  const isReadable = options.canReadMailFiles ? "TRUE" : NOT_IN_MAIL_FILE;
  const queued = sqlAll<{ readonly item_rowid: number }>(
    store.db,
    `SELECT q.item_rowid FROM search_reindex_queue q WHERE ${isReadable}
     ORDER BY q.item_rowid DESC LIMIT ?`,
    ITEMS_PER_PASS,
  );
  const oldestQueued = queued.at(-1)?.item_rowid;
  if (oldestQueued === undefined) return;
  const rows = sqlAll<QueuedItemRow>(
    store.db,
    `SELECT i.rowid, i.id, i.container_id, i.account_id, i.sender_name, i.sender_email, i.subject, i.snippet,
            i.body_ref, i.global_key, b.rich_codec, b.rich_ir_blob
     FROM search_reindex_queue q
     JOIN items i ON i.rowid = q.item_rowid
     LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE q.item_rowid >= ? AND ${isReadable}`,
    oldestQueued,
  );
  store.transaction(() => {
    for (const row of rows) {
      const seq = store.getAccountSeq(row.account_id);
      const bodyText = tryReadStoredBody(store.db, row);
      if (seq === undefined || bodyText === undefined) continue;
      indexAccountFtsItem(store.db, {
        seq,
        rowid: row.rowid,
        subject: row.subject,
        senderName: row.sender_name,
        senderEmail: row.sender_email,
        bodyText,
        isUpdate: true,
      });
    }
    resetLastInsertRowid(store.db);
    store.db
      .prepare(`DELETE FROM search_reindex_queue AS q WHERE q.item_rowid >= ? AND ${isReadable}`)
      .run(oldestQueued);
  });
  store.bumpRevision();
}
