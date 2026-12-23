// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../store/queryRows.ts";
import {
  buildMailboxRelPath,
  decodeUrlSegment,
  EXCLUDED_MAILBOX_PATTERN,
  findEnvelopeIndex,
  isInboxPath,
  resolveEmlxPath,
} from "./mailPaths.ts";
import type { SparseMailSnapshot } from "./mailSnapshotDiff.ts";
import { decodeMimeHeaderWord } from "./mailSyncHelpers.ts";

export { decodeUrlSegment, findEnvelopeIndex, resolveEmlxPath } from "./mailPaths.ts";
export { diffSparseMailSnapshots, type SparseMailSnapshot } from "./mailSnapshotDiff.ts";

/** One envelope metadata row projected read-only from Apple Mail's `Envelope Index`. */
export interface MailEnvelopeRecord {
  readonly rowId: number;
  readonly globalMessageId: number;
  readonly rfcMessageId: string;
  readonly conversationId: number;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly mailboxUrl: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly subject: string;
  readonly summary: string;
  readonly dateReceivedMs: number;
  readonly read: boolean;
  readonly flagged: boolean;
  readonly deleted: boolean;
  readonly labelMailboxIds: ReadonlyArray<number>;
  readonly emlxPath?: string | undefined;
  readonly attachments: ReadonlyArray<{ readonly attachmentId: string; readonly name: string }>;
}

/** What tells a message in Apple Mail's index apart from others, and where it is kept. */
export type MailEnvelopeIdentity = Pick<
  MailEnvelopeRecord,
  "rowId" | "rfcMessageId" | "accountId" | "mailboxUrl" | "senderEmail" | "dateReceivedMs"
>;

/** Captures a compact sparse sorted snapshot of `messages` and `labels` for exact periodic diffs. */
export function captureSparseMailSnapshot(indexPath: string): SparseMailSnapshot {
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 2000 });
  try {
    const msgRows = db
      .prepare(
        `SELECT ROWID, (mailbox * 8 + read + flagged * 2 + (deleted != 0) * 4) AS st
         FROM messages ORDER BY ROWID ASC`,
      )
      .all() as Array<{ readonly ROWID: number; readonly st: number }>;
    const rowIds = new Uint32Array(msgRows.length);
    const states = new Uint32Array(msgRows.length);
    for (let i = 0; i < msgRows.length; i += 1) {
      rowIds[i] = msgRows[i]?.ROWID ?? 0;
      states[i] = msgRows[i]?.st ?? 0;
    }
    const hasLabels =
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'labels'`).get() !==
      undefined;
    if (!hasLabels) {
      return {
        rowIds,
        states,
        labelMessageIds: new Uint32Array(0),
        labelMailboxIds: new Uint32Array(0),
      };
    }
    const lblRows = db
      .prepare(`SELECT message_id, mailbox_id FROM labels ORDER BY message_id ASC, mailbox_id ASC`)
      .all() as Array<{ readonly message_id: number; readonly mailbox_id: number }>;
    const labelMessageIds = new Uint32Array(lblRows.length);
    const labelMailboxIds = new Uint32Array(lblRows.length);
    for (let i = 0; i < lblRows.length; i += 1) {
      labelMessageIds[i] = lblRows[i]?.message_id ?? 0;
      labelMailboxIds[i] = lblRows[i]?.mailbox_id ?? 0;
    }
    return { rowIds, states, labelMessageIds, labelMailboxIds };
  } finally {
    db.close();
  }
}

/** The columns of Apple Mail's index a message is recognised by. */
export interface RawEnvelopeIdentity {
  readonly rowId: number;
  readonly globalId: number;
  readonly dateReceived: number;
  readonly mailboxUrl: string;
  readonly senderEmail: string;
  readonly rfcMessageId: string;
}

interface RawEnvelopeRow extends RawEnvelopeIdentity {
  readonly convId: number;
  readonly read: number;
  readonly flagged: number;
  readonly deleted: number;
  readonly senderName: string;
  readonly subject: string;
  readonly summary: string;
}

interface HydrateContext {
  readonly versionRoot: string;
  readonly storeUuid: string;
  readonly hasAttachments: boolean;
  readonly hasLabels: boolean;
}

function readRowExtras(db: DatabaseSync, rowId: number, ctx: HydrateContext) {
  const attachments = ctx.hasAttachments
    ? (db
        .prepare(`SELECT attachment_id AS attachmentId, name FROM attachments WHERE message = ?`)
        .all(rowId) as Array<{ readonly attachmentId: string; readonly name: string }>)
    : [];
  const labelMailboxIds = ctx.hasLabels
    ? (
        db.prepare(`SELECT mailbox_id FROM labels WHERE message_id = ?`).all(rowId) as Array<{
          readonly mailbox_id: number;
        }>
      ).map((r) => r.mailbox_id)
    : [];
  return { attachments, labelMailboxIds };
}

function parseActiveMailboxUrl(
  url: string,
): { readonly rawAccount: string; readonly rawPath: string; readonly decodedPath: string } | null {
  const match = /^([a-z0-9+.-]+):\/\/([^/]+)\/(.+)$/i.exec(url);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  if (match[1].toLowerCase() === "local") return null;
  const decodedPath = decodeUrlSegment(match[3]);
  if (EXCLUDED_MAILBOX_PATTERN.test(decodedPath)) return null;
  return { rawAccount: match[2], rawPath: match[3], decodedPath };
}

export function identifyEnvelopeRow(row: RawEnvelopeIdentity): MailEnvelopeIdentity | undefined {
  const rawAccount = /^[a-z0-9+.-]+:\/\/([^/]+)\//i.exec(row.mailboxUrl)?.[1];
  if (rawAccount === undefined) return undefined;
  const account = decodeUrlSegment(rawAccount);
  const rawDateMs = row.dateReceived > 1e11 ? row.dateReceived : row.dateReceived * 1000;
  const isPlausibleDate = rawDateMs >= 0 && rawDateMs <= 4_102_444_800_000;
  return {
    rowId: row.rowId,
    rfcMessageId: row.rfcMessageId || `<global-${String(row.globalId)}@airdust.local>`,
    accountId: account.includes("@") ? `mail:${account.toLowerCase()}` : `mail:uuid:${account}`,
    mailboxUrl: row.mailboxUrl,
    senderEmail: row.senderEmail,
    dateReceivedMs: isPlausibleDate ? rawDateMs : 0,
  };
}

function hydrateEnvelopeRow(
  db: DatabaseSync,
  row: RawEnvelopeRow,
  ctx: HydrateContext,
): MailEnvelopeRecord | undefined {
  const parsed = parseActiveMailboxUrl(row.mailboxUrl);
  const identity = identifyEnvelopeRow(row);
  if (parsed === null || identity === undefined) return undefined;
  const { attachments, labelMailboxIds } = readRowExtras(db, row.rowId, ctx);
  const emlxPath = resolveEmlxPath({
    versionRoot: ctx.versionRoot,
    mailboxRelPath: buildMailboxRelPath(parsed.rawAccount, parsed.rawPath),
    storeUuid: ctx.storeUuid,
    rowId: row.rowId,
  });
  return {
    ...identity,
    globalMessageId: row.globalId,
    conversationId: row.convId,
    accountAddress: decodeUrlSegment(parsed.rawAccount),
    senderName: decodeMimeHeaderWord(row.senderName),
    subject: decodeMimeHeaderWord(row.subject),
    summary: row.summary,
    read: row.read === 1,
    flagged: row.flagged === 1,
    deleted: row.deleted !== 0,
    labelMailboxIds,
    emlxPath,
    attachments,
  };
}

const DEFAULT_PER_ACCOUNT_LIMIT = 400;

const ENVELOPE_SELECT_COLUMNS = `
  SELECT m.ROWID AS rowId, m.global_message_id AS globalId, m.conversation_id AS convId,
         m.date_received AS dateReceived, m.read, m.flagged, m.deleted, mb.url AS mailboxUrl,
         coalesce(a.address, '') AS senderEmail,
         coalesce(nullif(trim(a.comment), ''), nullif(trim(a.address), ''), 'Unknown') AS senderName,
         coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary,
         coalesce(mgd.message_id_header, '') AS rfcMessageId`;

const ENVELOPE_OPTIONAL_JOINS = `
  LEFT JOIN addresses a ON a.ROWID = m.sender
  LEFT JOIN subjects s ON s.ROWID = m.subject
  LEFT JOIN summaries sum ON sum.ROWID = m.summary
  LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id`;

function collectInboxMailboxIdsByAccount(db: DatabaseSync): Map<string, Array<number>> {
  const byAccount = new Map<string, Array<number>>();
  const rows = sqlAll<{ readonly id: number; readonly url: string }>(
    db,
    `SELECT ROWID AS id, url FROM mailboxes WHERE url IS NOT NULL`,
  );
  for (const row of rows) {
    const parsed = parseActiveMailboxUrl(row.url);
    if (parsed === null || !isInboxPath(parsed.decodedPath)) continue;
    const list = byAccount.get(parsed.rawAccount) ?? [];
    list.push(Math.trunc(row.id));
    byAccount.set(parsed.rawAccount, list);
  }
  return byAccount;
}

function queryAccountInboxRows(
  db: DatabaseSync,
  inboxIds: ReadonlyArray<number>,
  hasLabels: boolean,
  perAccountLimit: number,
): Array<RawEnvelopeRow> {
  if (inboxIds.length === 0) return [];
  const idList = inboxIds.map((id) => String(id)).join(",");
  const seen = new Set<number>();
  const merged: Array<RawEnvelopeRow> = [];
  const collect = (rows: ReadonlyArray<RawEnvelopeRow>) => {
    for (const row of rows) {
      if (seen.has(row.rowId)) continue;
      if (parseActiveMailboxUrl(row.mailboxUrl) === null) continue;
      seen.add(row.rowId);
      merged.push(row);
    }
  };
  collect(
    sqlAll<RawEnvelopeRow>(
      db,
      `${ENVELOPE_SELECT_COLUMNS}
       FROM messages m
       JOIN mailboxes mb ON mb.ROWID = m.mailbox
       ${ENVELOPE_OPTIONAL_JOINS}
       WHERE m.deleted = 0 AND m.mailbox IN (${idList})
       ORDER BY m.date_received DESC
       LIMIT ?`,
      perAccountLimit,
    ),
  );
  if (hasLabels) {
    collect(
      sqlAll<RawEnvelopeRow>(
        db,
        `${ENVELOPE_SELECT_COLUMNS}
         FROM labels l
         JOIN messages m ON m.ROWID = l.message_id
         JOIN mailboxes mb ON mb.ROWID = m.mailbox
         ${ENVELOPE_OPTIONAL_JOINS}
         WHERE m.deleted = 0 AND l.mailbox_id IN (${idList})
         ORDER BY m.date_received DESC
         LIMIT ?`,
        perAccountLimit,
      ),
    );
  }
  merged.sort((a, b) => b.dateReceived - a.dateReceived);
  return merged.slice(0, perAccountLimit);
}

/** Reads recent Inbox envelopes per account read-only from Apple Mail's `Envelope Index`. */
export function readMailEnvelopes(options: {
  readonly mailRoot?: string | undefined;
  readonly limit?: number | undefined;
}): Array<MailEnvelopeRecord> {
  const found = findEnvelopeIndex(options.mailRoot);
  if (found === undefined) return [];
  const db = new DatabaseSync(found.indexPath, { readOnly: true, timeout: 2000 });
  try {
    const uuidRow = db.prepare(`SELECT value FROM properties WHERE key = 'UUID'`).get() as
      | { readonly value: string }
      | undefined;
    const hasTable = (name: string) =>
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !==
      undefined;
    const hasLabels = hasTable("labels");
    const inboxByAccount = collectInboxMailboxIdsByAccount(db);
    const totalLimit = options.limit ?? 5000;
    const perAccountLimit = Math.min(DEFAULT_PER_ACCOUNT_LIMIT, totalLimit);
    const ctx: HydrateContext = {
      versionRoot: found.versionRoot,
      storeUuid: uuidRow?.value ?? "STORE",
      hasAttachments: hasTable("attachments"),
      hasLabels,
    };
    const out: Array<MailEnvelopeRecord> = [];
    for (const inboxIds of inboxByAccount.values()) {
      const rows = queryAccountInboxRows(db, inboxIds, hasLabels, perAccountLimit);
      for (const row of rows) {
        const hydrated = hydrateEnvelopeRow(db, row, ctx);
        if (hydrated !== undefined) out.push(hydrated);
      }
    }
    out.sort((a, b) => b.dateReceivedMs - a.dateReceivedMs);
    return out.slice(0, totalLimit);
  } finally {
    db.close();
  }
}
