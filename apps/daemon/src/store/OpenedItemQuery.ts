import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, InboxItemView } from "@airdust/contracts";

import { readMailFolderEnvelopeById } from "../adapters/mail/mailFolderEnvelope.ts";
import { formatRowTime } from "../adapters/mail/mailFolders.ts";
import { decodeMimeHeaderWord, personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { queryInboxItemById } from "./InboxQueries.ts";
import { sqlGet } from "./queryRows.ts";

function readFolderMessage(db: DatabaseSync, rowId: number): InboxItemView | undefined {
  const envelope = readMailFolderEnvelopeById(rowId);
  if (envelope === undefined) return undefined;
  const account = sqlGet<{ readonly label: string }>(
    db,
    `SELECT label FROM accounts WHERE id = ? AND enabled = 1`,
    envelope.accountId,
  );
  if (account === undefined) return undefined;
  const sender = decodeMimeHeaderWord(envelope.senderName);
  const { initials, tint } = personMeta(envelope.senderEmail, sender, false);
  return {
    id: `folder-row-${String(rowId)}`,
    kind: "mail",
    source: "mail",
    accountId: envelope.accountId,
    account: account.label,
    ...formatRowTime(envelope.dateReceivedMs),
    sender,
    senderEmail: envelope.senderEmail || undefined,
    title: decodeMimeHeaderWord(envelope.subject),
    snippet: envelope.summary,
    arrivedAt: envelope.dateReceivedMs,
    initials,
    tint: tint as AvatarTint,
    unread: false,
    flagged: false,
    rev: 1,
  };
}

/** Finds the item behind a link, wherever it now lives. `undefined` once it was deleted. */
export function queryOpenedItem(
  db: DatabaseSync,
  options: { readonly id: string; readonly liveNowMs: number | undefined },
): InboxItemView | undefined {
  const inboxItem = queryInboxItemById(db, options);
  if (inboxItem?.triageState === "deleted") return undefined;
  if (inboxItem !== undefined) return inboxItem;
  const mailRowId = /^(?:folder|mail)-row-(\d+)$/.exec(options.id)?.[1];
  return mailRowId === undefined ? undefined : readFolderMessage(db, Number(mailRowId));
}
