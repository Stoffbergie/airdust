// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../store/queryRows.ts";
import { decodeUrlSegment, findEnvelopeIndex, resolveEmlxPath } from "./envelopeReader.ts";

interface FolderEnvelopeRow {
  readonly rowId: number;
  readonly dateReceived: number;
  readonly mailboxUrl: string;
  readonly senderEmail: string;
  readonly senderName: string;
  readonly subject: string;
  readonly summary: string;
}

/** Envelope metadata for a single message read directly from an Apple Mail folder. */
export interface FolderEnvelopeDetailRow {
  readonly rowId: number;
  readonly accountId: string;
  readonly mailboxUrl: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly subject: string;
  readonly summary: string;
  readonly dateReceivedMs: number;
  readonly emlxPath?: string | undefined;
}

function buildFolderEnvelopeDetail(
  row: FolderEnvelopeRow,
  versionRoot: string,
  storeUuid: string,
): FolderEnvelopeDetailRow | undefined {
  const match = /^([a-z0-9+.-]+):\/\/([^/]+)\/(.+)$/i.exec(row.mailboxUrl);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    return undefined;
  }
  if (match[1].toLowerCase() === "local") return undefined;
  const rawAccount = decodeUrlSegment(match[2]);
  const accountId = rawAccount.includes("@")
    ? `mail:${rawAccount.toLowerCase()}`
    : `mail:uuid:${rawAccount}`;
  const segments = match[3]
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => {
      const decoded = decodeUrlSegment(s);
      return decoded.endsWith(".mbox") ? decoded : `${decoded}.mbox`;
    });
  const emlxPath = resolveEmlxPath({
    versionRoot,
    mailboxRelPath: NodePath.join(rawAccount, ...segments),
    storeUuid,
    rowId: row.rowId,
  });
  return {
    rowId: row.rowId,
    accountId,
    mailboxUrl: row.mailboxUrl,
    senderName: row.senderName.trim() || row.senderEmail.trim() || "Unknown",
    senderEmail: row.senderEmail,
    subject: row.subject || "(no subject)",
    summary: row.summary || row.subject || "",
    dateReceivedMs: row.dateReceived > 1e11 ? row.dateReceived : row.dateReceived * 1000,
    emlxPath,
  };
}

/** Reads a single Apple Mail envelope + `.emlx` path by ROWID for folder message detail view. */
export function readMailFolderEnvelopeById(
  rowId: number,
  mailRoot?: string,
): FolderEnvelopeDetailRow | undefined {
  try {
    const found = findEnvelopeIndex(mailRoot);
    if (found === undefined) return undefined;
    const db = new DatabaseSync(found.indexPath, { readOnly: true, timeout: 2000 });
    try {
      const uuidRow = sqlGet<{ readonly value: string }>(
        db,
        `SELECT value FROM properties WHERE key = 'UUID'`,
      );
      const row = sqlGet<FolderEnvelopeRow>(
        db,
        `SELECT m.ROWID AS rowId, m.date_received AS dateReceived,
                mb.url AS mailboxUrl,
                coalesce(a.address, '') AS senderEmail,
                coalesce(nullif(trim(a.comment), ''), nullif(trim(a.address), ''), 'Unknown') AS senderName,
                coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary
         FROM messages m
         JOIN mailboxes mb ON mb.ROWID = m.mailbox
         LEFT JOIN addresses a ON a.ROWID = m.sender
         LEFT JOIN subjects s ON s.ROWID = m.subject
         LEFT JOIN summaries sum ON sum.ROWID = m.summary
         WHERE m.ROWID = ? AND m.deleted = 0`,
        rowId,
      );
      return row !== undefined
        ? buildFolderEnvelopeDetail(row, found.versionRoot, uuidRow?.value ?? "STORE")
        : undefined;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}
