// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";

import { toPartitionTableName } from "@airdust/shared/accounts/accountKey";

import { FLAGGED_CHAT_FLAG, READ_FLAG } from "../modules/chat/store/list/shownInChannel.ts";
import {
  encodeMessageBody,
  type MessageBody,
} from "../modules/chat/store/messages/storedMessageBody.ts";
import { toIndexText } from "../modules/search/searchText.ts";
import { encodeLosslessBlob } from "./blobCodec.ts";

/** Input record for inserting an item with event-time-packed rowid and lossless blob. */
export interface UpsertItemInput {
  readonly id: string;
  readonly accountId: string;
  readonly source: string;
  readonly kind: string;
  readonly threadId: string;
  readonly containerId?: string | undefined;
  readonly parentItemId?: string | undefined;
  readonly externalId: string;
  readonly globalKey: string;
  readonly senderSubjectId: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly senderInitials: string;
  readonly senderTint: string;
  readonly senderAvatarUrl?: string | undefined;
  readonly createdAt: number;
  readonly subject: string;
  readonly snippet: string;
  readonly bodyText: string;
  readonly flagsMask?: number | undefined;
  readonly replyCount?: number | undefined;
  readonly reactionsJson?: string | undefined;
  readonly bodyState: 0 | 1 | 2 | 3;
  readonly bodyRef?: string | undefined;
  readonly richIr?: MessageBody | undefined;
  readonly sourceRaw?: unknown;
  readonly containerIds?: ReadonlyArray<string> | undefined;
}

/** The words of one item that search can find. */
export interface SearchEntry {
  readonly seq: number;
  readonly rowid: number | bigint;
  readonly subject: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly bodyText: string;
  readonly isUpdate: boolean;
}

/**
 * Resets SQLite's `last_insert_rowid()` after FTS5 shadow-table writes that exceed
 * `MAX_SAFE_INTEGER`.
 */
export function resetLastInsertRowid(db: DatabaseSync): void {
  const stmt = db.prepare(`INSERT OR REPLACE INTO _rowid_reset(id) VALUES (1)`);
  stmt.setReadBigInts(true);
  stmt.run();
}

/** Removes an item's entries from both search tables. Afterwards `resetLastInsertRowid` is due. */
function deleteAccountFtsItem(db: DatabaseSync, seq: number, rowid: number | bigint): void {
  const bodyTable = toPartitionTableName("body", seq);
  const headTable = toPartitionTableName("head", seq);
  const delBody = db.prepare(`DELETE FROM ${bodyTable} WHERE rowid = ?`);
  delBody.setReadBigInts(true);
  delBody.run(rowid);
  const delHead = db.prepare(`DELETE FROM ${headTable} WHERE rowid = ?`);
  delHead.setReadBigInts(true);
  delHead.run(rowid);
}

/** Writes an item's entries to both search tables. Afterwards `resetLastInsertRowid` is due. */
export function indexAccountFtsItem(db: DatabaseSync, options: SearchEntry): void {
  const bodyTable = toPartitionTableName("body", options.seq);
  const headTable = toPartitionTableName("head", options.seq);
  if (options.isUpdate) {
    deleteAccountFtsItem(db, options.seq, options.rowid);
  }
  const subject = toIndexText(options.subject);
  const sender = toIndexText(`${options.senderName} ${options.senderEmail}`);
  const insBody = db.prepare(
    `INSERT INTO ${bodyTable}(rowid, subject, sender, body) VALUES (?, ?, ?, ?)`,
  );
  insBody.setReadBigInts(true);
  insBody.run(options.rowid, subject, sender, toIndexText(options.bodyText));

  const insHead = db.prepare(`INSERT INTO ${headTable}(rowid, subject, sender) VALUES (?, ?, ?)`);
  insHead.setReadBigInts(true);
  insHead.run(options.rowid, subject, sender);
}

interface WaitingWrite {
  readonly rowid: number | bigint;
  readonly write: () => void;
}

/**
 * Keeps the search entries of a transaction until its end and writes them in one go, oldest item
 * first. In between other writes, or out of order, SQLite would write its search index out for
 * nearly every entry.
 */
export class SearchEntryWrites {
  private readonly db: DatabaseSync;
  private waiting: Array<WaitingWrite> = [];

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  index(entry: SearchEntry): void {
    this.waiting.push({
      rowid: entry.rowid,
      write: () => indexAccountFtsItem(this.db, entry),
    });
  }

  remove(seq: number, rowid: number | bigint): void {
    this.waiting.push({ rowid, write: () => deleteAccountFtsItem(this.db, seq, rowid) });
  }

  /** Has to run before the transaction is committed. */
  apply(): void {
    if (this.waiting.length === 0) return;
    this.waiting.sort((a, b) => Number(a.rowid) - Number(b.rowid));
    for (const { write } of this.waiting) write();
    resetLastInsertRowid(this.db);
  }

  clear(): void {
    this.waiting = [];
  }
}

function persistItemExtras(db: DatabaseSync, rowid: number | bigint, input: UpsertItemInput): void {
  if (input.containerIds !== undefined) {
    db.prepare(`DELETE FROM item_containers WHERE item_id = ?`).run(input.id);
    const insLink = db.prepare(
      `INSERT OR IGNORE INTO item_containers(item_id, container_id) VALUES (?, ?)`,
    );
    for (const containerId of input.containerIds) {
      insLink.run(input.id, containerId);
    }
  }
  const hasBlobs = input.richIr !== undefined || input.sourceRaw !== undefined;
  if (input.bodyState !== 1 || !hasBlobs) {
    return;
  }
  const richEnc = encodeMessageBody(input.richIr ?? { text: input.bodyText }, input.snippet);
  const rawEnc = encodeLosslessBlob(input.sourceRaw ?? {});
  db.prepare(
    `INSERT INTO item_blobs(item_rowid, rich_codec, raw_codec, rich_ir_blob, source_raw_blob, raw_hash)
     VALUES (?, ?, ?, ?, ?, '')
     ON CONFLICT(item_rowid) DO UPDATE SET
       rich_codec = excluded.rich_codec, raw_codec = excluded.raw_codec,
       rich_ir_blob = excluded.rich_ir_blob, source_raw_blob = excluded.source_raw_blob,
       raw_hash = excluded.raw_hash`,
  ).run(rowid, richEnc.codec, rawEnc.codec, richEnc.bytes, rawEnc.bytes);
}

/** Inserts or updates the canonical item row while preserving local reactions on conflict. */
export function persistItemRow(
  db: DatabaseSync,
  rowid: number | bigint,
  input: UpsertItemInput,
): void {
  db.prepare(
    `INSERT INTO items(
       rowid, id, account_id, source, kind, thread_id, container_id, parent_item_id,
       external_id, global_key, sender_subject_id, sender_name, sender_email,
       sender_initials, sender_tint, sender_avatar_url, created_at, subject, snippet,
       flags_mask, reply_count, reactions_json, body_state, body_ref
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       subject = excluded.subject, snippet = excluded.snippet,
       flags_mask = excluded.flags_mask | (items.flags_mask & ${String(READ_FLAG | FLAGGED_CHAT_FLAG)}),
       reply_count = MAX(items.reply_count, excluded.reply_count),
       reactions_json = CASE WHEN items.reactions_json != '[]' THEN items.reactions_json ELSE excluded.reactions_json END,
       body_state = excluded.body_state, body_ref = excluded.body_ref`,
  ).run(
    rowid,
    input.id,
    input.accountId,
    input.source,
    input.kind,
    input.threadId,
    input.containerId ?? null,
    input.parentItemId ?? null,
    input.externalId,
    input.globalKey,
    input.senderSubjectId,
    input.senderName,
    input.senderEmail,
    input.senderInitials,
    input.senderTint,
    input.senderAvatarUrl ?? null,
    input.createdAt,
    input.subject,
    input.snippet,
    input.flagsMask ?? 0,
    input.replyCount ?? 0,
    input.reactionsJson ?? "[]",
    input.bodyState,
    input.bodyRef ?? null,
  );
  persistItemExtras(db, rowid, input);
}
