import type { DatabaseSync } from "node:sqlite";

import type { InboxItemView } from "@airdust/contracts";
import { isSameShownMessage, rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

import {
  readMailFolderEnvelopeById,
  readShownFolderMessage,
} from "../adapters/mail/mailFolderEnvelope.ts";
import { toFolderItem } from "../adapters/mail/mailFolders.ts";
import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { queryInboxItemById } from "./InboxQueries.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";

function readFolderMessage(db: DatabaseSync, id: string): InboxItemView | undefined {
  const rowId = /^(?:folder|mail)-row-(\d+)$/.exec(id)?.[1];
  const envelope =
    rowId === undefined
      ? readShownFolderMessage(id.replace(/^mail-row-/, "folder-row-"))
      : readMailFolderEnvelopeById(Number(rowId));
  if (envelope === undefined) return undefined;
  const account = sqlGet<{ readonly label: string }>(
    db,
    `SELECT label FROM accounts WHERE id = ? AND enabled = 1`,
    envelope.accountId,
  );
  if (account === undefined) return undefined;
  const accountLabels = new Map([[envelope.accountId, account.label]]);
  return { ...toFolderItem(envelope, accountLabels), unread: false, flagged: false };
}

interface StoredMessageRow extends StoredMailIdentity {
  readonly id: string;
  readonly thread_id: string;
}

const SELECT_MESSAGES = `SELECT id, thread_id, external_id, account_id, global_key, sender_email, created_at
  FROM items`;

/** The stored item an id names. Nothing when its number is another message's now. */
export function findNamedItemId(db: DatabaseSync, id: string): string | undefined {
  const itemId = rowIdOfShownMessage(id);
  if (itemId === id || !itemId.startsWith("mail-row-")) return id;
  const stored = sqlGet<StoredMessageRow>(db, `${SELECT_MESSAGES} WHERE id = ?`, itemId);
  return stored !== undefined && shownMessageId(stored) === id ? itemId : undefined;
}

/**
 * The stored item a message id meant, also when a rebuilt index gave the message another number.
 * Nothing when it is gone, or when copies of it are in more than one conversation. Looking for
 * another number reads every stored mail, so this is for what a person does.
 */
export function resolveItemId(db: DatabaseSync, id: string): string | undefined {
  const itemId = findNamedItemId(db, id);
  if (itemId !== undefined) return itemId;
  const renumbered = sqlAll<StoredMessageRow>(
    db,
    `${SELECT_MESSAGES} WHERE source = 'mail'`,
  ).filter((row) => isSameShownMessage(shownMessageId(row), id));
  const threadIds = new Set(renumbered.map((row) => row.thread_id));
  return threadIds.size === 1 ? renumbered[0]?.id : undefined;
}

/** Finds the item behind a link, wherever it now lives. `undefined` once it was deleted. */
export function queryOpenedItem(
  db: DatabaseSync,
  options: { readonly id: string; readonly liveNowMs: number | undefined },
): InboxItemView | undefined {
  const id = resolveItemId(db, options.id);
  if (id === undefined) return undefined;
  const inboxItem = queryInboxItemById(db, { ...options, id });
  if (inboxItem?.triageState === "deleted") return undefined;
  return inboxItem ?? readFolderMessage(db, options.id);
}
