import type { DatabaseSync } from "node:sqlite";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { getMailReader } from "../../appModules.ts";
import { resolveItemId } from "../../inbox/store/OpenedItemQuery.ts";
import {
  isCompletedMessage,
  isNumberedMessageId,
  shownFolderMessageId,
  shownMessageId,
  type StoredMailIdentity,
} from "../../mail/store/mailIdentity.ts";

/**
 * The message or note a reminder was made from. A mail also keeps its Message-ID, to find it in
 * Apple Mail once it has left the inbox.
 */
export interface ReminderLink {
  readonly itemId: string;
  readonly messageId: string | null;
}

/** Remembers which message or note a reminder was made from. */
export function linkReminder(store: StoreDb, reminderId: string, link: ReminderLink): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO reminder_links(reminder_id, item_id, message_id) VALUES (?, ?, ?)`,
    )
    .run(reminderId, link.itemId, link.messageId);
  store.bumpRevision();
}

/** Keeps the reminders of a message with it when it gets another id. */
export function moveReminderLinks(store: StoreDb, oldItemId: string, newItemId: string): void {
  store.db
    .prepare(`UPDATE reminder_links SET item_id = ? WHERE item_id = ?`)
    .run(newItemId, oldItemId);
}

function toMailLink(itemId: string, messageId: string): ReminderLink {
  return { itemId, messageId: isNumberedMessageId(messageId) ? null : messageId };
}

function toStoredId(shownId: string): string {
  return shownId.replace(/^folder-row-/, "mail-row-");
}

/** Keeps the reminders of a mail with it when Apple Mail fills in its sender or Message-ID. */
export function moveCompletedMailLinks(
  store: StoreDb,
  itemId: string,
  env: Parameters<typeof isCompletedMessage>[1],
): void {
  const stored = sqlGet<StoredMailIdentity>(
    store.db,
    `SELECT external_id, account_id, global_key, sender_email, created_at FROM items WHERE id = ?`,
    itemId,
  );
  if (stored === undefined || !isCompletedMessage(stored, env)) return;
  const oldId = shownMessageId({ ...stored, id: itemId });
  const link = toMailLink(toStoredId(shownFolderMessageId(env)), env.rfcMessageId);
  if (link.itemId === oldId) return;
  store.db
    .prepare(`UPDATE reminder_links SET item_id = ?, message_id = ? WHERE item_id = ?`)
    .run(link.itemId, link.messageId, oldId);
}

/** The message an inbox row shows, which has an id of its own there. */
function findShownItemId(db: DatabaseSync, inboxId: string): string | undefined {
  return sqlGet<{ readonly id: string }>(
    db,
    `SELECT i.id FROM inbox_items n JOIN items i ON i.id = n.target_id
     AND i.account_id = n.account_id WHERE n.id = ?`,
    inboxId,
  )?.id;
}

/**
 * What to remember a message, note or conversation that is shown now by. Nothing for a mail in a
 * mail folder that Airdust does not keep and that has no Message-ID, as it cannot be found again.
 * Refuses when the message on screen cannot be found any more.
 */
export function resolveReminderLink(db: DatabaseSync, shownId: string): ReminderLink | undefined {
  const itemId = findShownItemId(db, shownId) ?? resolveItemId(db, toStoredId(shownId));
  const row = sqlGet<StoredMailIdentity & { readonly id: string; readonly source: string }>(
    db,
    `SELECT id, source, external_id, account_id, global_key, sender_email, created_at
     FROM items WHERE id IN (?, ?) AND account_id IN (SELECT id FROM accounts WHERE enabled = 1)`,
    itemId ?? "",
    `item-${shownId}`,
  );
  if (row?.source === "mail") return toMailLink(shownMessageId(row), row.global_key);
  if (row !== undefined) return { itemId: row.id, messageId: null };
  if (!shownId.startsWith("folder-row-"))
    throw new KnownFailure("That message is no longer in Airdust");
  const env = getMailReader().messages.findByShownId(shownId);
  if (env === undefined) {
    throw new KnownFailure(
      "Apple Mail no longer shows this message here. Open it again and try once more",
    );
  }
  if (isNumberedMessageId(env.rfcMessageId)) return undefined;
  return toMailLink(toStoredId(shownId), env.rfcMessageId);
}
