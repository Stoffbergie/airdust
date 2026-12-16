// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../store/queryRows.ts";
import type { SparseMailSnapshot } from "./mailSnapshotDiff.ts";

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

export const EXCLUDED_MAILBOX_PATTERN =
  /(?:^|\/)(?:\[gmail\]\/)?(?:trash|deleted(?:%20|\s)+messages|deleted(?:%20|\s)+items|junk|spam|bulk|drafts|archive|sent(?:%20|\s)+messages|sent(?:%20|\s)+mail|sent)(?:\.mbox)?$/i;

export const GMAIL_ALL_MAIL_PATTERN = /(?:^|\/)\[gmail\]\/all(?:%20|\s)+mail(?:\.mbox)?$/i;

export function decodeUrlSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function buildMailboxRelPath(accountSegment: string, rawMailboxPath: string): string {
  const segments = rawMailboxPath
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => {
      const decoded = decodeUrlSegment(s);
      return decoded.endsWith(".mbox") ? decoded : `${decoded}.mbox`;
    });
  return NodePath.join(decodeUrlSegment(accountSegment), ...segments);
}

/** Locates the highest `V<N>/MailData/Envelope Index` under a Mail root directory. */
export function findEnvelopeIndex(
  mailRoot = NodePath.join(NodeOS.homedir(), "Library", "Mail"),
): { readonly versionRoot: string; readonly indexPath: string } | undefined {
  if (!NodeFS.existsSync(mailRoot)) {
    return undefined;
  }
  const versions = NodeFS.readdirSync(mailRoot)
    .map((name) => {
      const match = /^V(\d+)$/.exec(name);
      return match !== null ? { name, num: Number(match[1]) } : undefined;
    })
    .filter(
      (entry): entry is { readonly name: string; readonly num: number } => entry !== undefined,
    )
    .sort((a, b) => b.num - a.num);

  for (const version of versions) {
    const versionRoot = NodePath.join(mailRoot, version.name);
    const indexPath = NodePath.join(versionRoot, "MailData", "Envelope Index");
    if (NodeFS.existsSync(indexPath)) {
      return { versionRoot, indexPath };
    }
  }
  return undefined;
}

/** Computes Apple Mail's on-disk `.emlx` path using reversed thousands directory segments. */
export function resolveEmlxPath(options: {
  readonly versionRoot: string;
  readonly mailboxRelPath: string;
  readonly storeUuid: string;
  readonly rowId: number;
}): string | undefined {
  const thousands = Math.floor(options.rowId / 1000);
  const digits = thousands > 0 ? String(thousands).split("").reverse() : [];
  const messagesDir = NodePath.join(
    options.versionRoot,
    options.mailboxRelPath,
    options.storeUuid,
    "Data",
    ...digits,
    "Messages",
  );
  const full = NodePath.join(messagesDir, `${String(options.rowId)}.emlx`);
  if (NodeFS.existsSync(full)) {
    return full;
  }
  const partial = NodePath.join(messagesDir, `${String(options.rowId)}.partial.emlx`);
  return NodeFS.existsSync(partial) ? partial : undefined;
}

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

interface RawEnvelopeRow {
  readonly rowId: number;
  readonly globalId: number;
  readonly convId: number;
  readonly dateReceived: number;
  readonly read: number;
  readonly flagged: number;
  readonly deleted: number;
  readonly mailboxUrl: string;
  readonly senderEmail: string;
  readonly senderName: string;
  readonly subject: string;
  readonly summary: string;
  readonly rfcMessageId: string;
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

function hydrateEnvelopeRow(
  db: DatabaseSync,
  row: RawEnvelopeRow,
  ctx: HydrateContext,
): MailEnvelopeRecord | undefined {
  const accountMatch = /^[a-z]+:\/\/([^/]+)\/(.+)$/.exec(row.mailboxUrl);
  if (accountMatch === null || accountMatch[1] === undefined || accountMatch[2] === undefined) {
    return undefined;
  }
  const accountSegment = decodeUrlSegment(accountMatch[1]);
  const decodedMailbox = decodeUrlSegment(accountMatch[2]);
  if (EXCLUDED_MAILBOX_PATTERN.test(decodedMailbox)) {
    return undefined;
  }
  const { attachments, labelMailboxIds } = readRowExtras(db, row.rowId, ctx);
  if (ctx.hasLabels && GMAIL_ALL_MAIL_PATTERN.test(decodedMailbox)) {
    const inboxLabeled = db
      .prepare(
        `SELECT 1 FROM labels l JOIN mailboxes mb ON mb.ROWID = l.mailbox_id
         WHERE l.message_id = ? AND lower(mb.url) LIKE '%/inbox%' LIMIT 1`,
      )
      .get(row.rowId);
    if (inboxLabeled === undefined) {
      return undefined;
    }
  }
  const emlxPath = resolveEmlxPath({
    versionRoot: ctx.versionRoot,
    mailboxRelPath: buildMailboxRelPath(accountMatch[1], accountMatch[2]),
    storeUuid: ctx.storeUuid,
    rowId: row.rowId,
  });
  const dateMs = row.dateReceived > 1e11 ? row.dateReceived : row.dateReceived * 1000;
  const accountId = accountSegment.includes("@")
    ? `mail:${accountSegment.toLowerCase()}`
    : `mail:uuid:${accountSegment}`;
  return {
    rowId: row.rowId,
    globalMessageId: row.globalId,
    rfcMessageId: row.rfcMessageId || `<global-${String(row.globalId)}@airdust.local>`,
    conversationId: row.convId,
    accountId,
    accountAddress: accountSegment,
    mailboxUrl: row.mailboxUrl,
    senderName: row.senderName,
    senderEmail: row.senderEmail,
    subject: row.subject,
    summary: row.summary,
    dateReceivedMs: dateMs,
    read: row.read === 1,
    flagged: row.flagged === 1,
    deleted: row.deleted !== 0,
    labelMailboxIds,
    emlxPath,
    attachments,
  };
}

/** Reads recent email envelopes read-only from Apple Mail's `Envelope Index`. */
export function readMailEnvelopes(options: {
  readonly mailRoot?: string | undefined;
  readonly limit?: number | undefined;
}): Array<MailEnvelopeRecord> {
  const found = findEnvelopeIndex(options.mailRoot);
  if (found === undefined) {
    return [];
  }
  const db = new DatabaseSync(found.indexPath, { readOnly: true, timeout: 2000 });
  try {
    const uuidRow = db.prepare(`SELECT value FROM properties WHERE key = 'UUID'`).get() as
      | { readonly value: string }
      | undefined;
    const rows = sqlAll<RawEnvelopeRow>(
      db,
      `SELECT m.ROWID AS rowId, m.global_message_id AS globalId, m.conversation_id AS convId,
              m.date_received AS dateReceived, m.read, m.flagged, m.deleted, mb.url AS mailboxUrl,
              coalesce(a.address, '') AS senderEmail, coalesce(a.comment, a.address, 'Unknown') AS senderName,
              coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary,
              coalesce(mgd.message_id_header, '') AS rfcMessageId
       FROM messages m
       JOIN mailboxes mb ON mb.ROWID = m.mailbox
       LEFT JOIN addresses a ON a.ROWID = m.sender
       LEFT JOIN subjects s ON s.ROWID = m.subject
       LEFT JOIN summaries sum ON sum.ROWID = m.summary
       LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id
       WHERE m.deleted = 0
         AND lower(mb.url) NOT LIKE '%/trash%'
         AND lower(mb.url) NOT LIKE '%/junk%'
         AND lower(mb.url) NOT LIKE '%/spam%'
         AND lower(mb.url) NOT LIKE '%/deleted%'
         AND lower(mb.url) NOT LIKE '%/drafts%'
         AND lower(mb.url) NOT LIKE '%/sent%'
       ORDER BY m.date_received DESC
       LIMIT ?`,
      options.limit ?? 5000,
    );
    const hasTable = (name: string) =>
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !==
      undefined;
    const ctx: HydrateContext = {
      versionRoot: found.versionRoot,
      storeUuid: uuidRow?.value ?? "STORE",
      hasAttachments: hasTable("attachments"),
      hasLabels: hasTable("labels"),
    };
    const out: Array<MailEnvelopeRecord> = [];
    for (const row of rows) {
      const hydrated = hydrateEnvelopeRow(db, row, ctx);
      if (hydrated !== undefined) {
        out.push(hydrated);
      }
    }
    return out;
  } finally {
    db.close();
  }
}
