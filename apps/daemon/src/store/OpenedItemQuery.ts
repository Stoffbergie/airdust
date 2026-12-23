import type { DatabaseSync } from "node:sqlite";

import type { InboxItemView } from "@airdust/contracts";

import {
  readMailFolderEnvelopeById,
  readShownFolderMessage,
} from "../adapters/mail/mailFolderEnvelope.ts";
import { toFolderItem } from "../adapters/mail/mailFolders.ts";
import { queryInboxItemById } from "./InboxQueries.ts";
import { sqlGet } from "./queryRows.ts";

function readFolderMessage(db: DatabaseSync, id: string): InboxItemView | undefined {
  const rowId = /^(?:folder|mail)-row-(\d+)$/.exec(id)?.[1];
  const envelope =
    rowId === undefined ? readShownFolderMessage(id) : readMailFolderEnvelopeById(Number(rowId));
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

/** Finds the item behind a link, wherever it now lives. `undefined` once it was deleted. */
export function queryOpenedItem(
  db: DatabaseSync,
  options: { readonly id: string; readonly liveNowMs: number | undefined },
): InboxItemView | undefined {
  const inboxItem = queryInboxItemById(db, options);
  if (inboxItem?.triageState === "deleted") return undefined;
  return inboxItem ?? readFolderMessage(db, options.id);
}
