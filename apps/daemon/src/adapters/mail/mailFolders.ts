// @effect-diagnostics globalDate:off
import { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  InboxItemView,
  MailFolderKind,
  MailFolderSummary,
} from "@airdust/contracts";

import { sqlAll } from "../../store/queryRows.ts";
import { decodeUrlSegment, findEnvelopeIndex } from "./envelopeReader.ts";
import { decodeMimeHeaderWord, personMeta } from "./mailSyncHelpers.ts";

interface MailboxCountRow {
  readonly url: string;
  readonly totalCount: number;
  readonly unreadCount: number;
}

interface FolderMessageRow {
  readonly rowId: number;
  readonly dateReceived: number;
  readonly read: number;
  readonly flagged: number;
  readonly mailboxUrl: string;
  readonly senderEmail: string;
  readonly senderName: string;
  readonly subject: string;
  readonly summary: string;
}

function classifyMailboxRole(decodedPath: string): MailFolderKind {
  const leaf = decodedPath.replace(/\.mbox$/i, "").toLowerCase();
  if (/(?:^|\/)inbox$/.test(leaf)) return "inbox";
  if (/(?:^|\/)(?:\[gmail\]\/)?drafts?$/.test(leaf)) return "drafts";
  if (/(?:^|\/)(?:\[gmail\]\/)?(?:sent|sent messages|sent mail|sent items)$/.test(leaf)) {
    return "sent";
  }
  if (/(?:^|\/)(?:\[gmail\]\/)?(?:junk|spam|bulk|junk email)$/.test(leaf)) return "junk";
  if (/(?:^|\/)(?:\[gmail\]\/)?(?:trash|deleted messages|deleted items|bin)$/.test(leaf)) {
    return "trash";
  }
  if (/(?:^|\/)(?:\[gmail\]\/)?(?:archive|all mail)$/.test(leaf)) return "archive";
  return "mailbox";
}

function parseMailboxUrl(
  url: string,
): { readonly accountId: string; readonly rawAccount: string; readonly path: string } | undefined {
  const match = /^([a-z0-9+.-]+):\/\/([^/]+)\/(.+)$/i.exec(url);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    return undefined;
  }
  if (match[1].toLowerCase() === "local") return undefined;
  const rawAccount = decodeUrlSegment(match[2]);
  const accountId = rawAccount.includes("@")
    ? `mail:${rawAccount.toLowerCase()}`
    : `mail:uuid:${rawAccount}`;
  return { accountId, rawAccount, path: decodeUrlSegment(match[3]).replace(/\.mbox$/i, "") };
}

function folderDisplayName(decodedPath: string): string {
  const clean = decodedPath.replace(/^\[gmail\]\//i, "");
  const segments = clean.split("/").filter((s) => s.length > 0);
  return segments[segments.length - 1] ?? clean;
}

function hasLabelsTable(db: DatabaseSync): boolean {
  return (
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'labels'`).get() !==
    undefined
  );
}

/** Discovers all real Apple Mail folders with message and unread counts from `Envelope Index`. */
export function discoverMailFolders(
  mailRoot?: string,
  enabledAccountIds?: ReadonlySet<string>,
): Array<MailFolderSummary> {
  try {
    const found = findEnvelopeIndex(mailRoot);
    if (found === undefined) return [];
    const db = new DatabaseSync(found.indexPath, { readOnly: true, timeout: 2000 });
    try {
      const countsSql = hasLabelsTable(db)
        ? `SELECT mb.url AS url,
                  COUNT(DISTINCT mem.msg_id) AS totalCount,
                  SUM(CASE WHEN mem.read = 0 THEN 1 ELSE 0 END) AS unreadCount
           FROM mailboxes mb
           LEFT JOIN (
             SELECT m.ROWID AS msg_id, m.mailbox AS mb_id, m.read AS read
             FROM messages m
             WHERE m.deleted = 0
             UNION
             SELECT m.ROWID AS msg_id, l.mailbox_id AS mb_id, m.read AS read
             FROM labels l
             JOIN messages m ON m.ROWID = l.message_id
             WHERE m.deleted = 0
           ) mem ON mem.mb_id = mb.ROWID
           WHERE mb.url IS NOT NULL
           GROUP BY mb.ROWID`
        : `SELECT mb.url AS url,
                  COUNT(m.ROWID) AS totalCount,
                  SUM(CASE WHEN m.read = 0 THEN 1 ELSE 0 END) AS unreadCount
           FROM mailboxes mb
           LEFT JOIN messages m ON m.mailbox = mb.ROWID AND m.deleted = 0
           WHERE mb.url IS NOT NULL
           GROUP BY mb.ROWID`;
      const rows = sqlAll<MailboxCountRow>(db, countsSql);
      const out: Array<MailFolderSummary> = [];
      for (const row of rows) {
        const parsed = parseMailboxUrl(row.url);
        if (parsed === undefined) continue;
        if (enabledAccountIds !== undefined && !enabledAccountIds.has(parsed.accountId)) continue;
        const role = classifyMailboxRole(parsed.path);
        if (/^\[gmail\]$/i.test(parsed.path)) continue;
        out.push({
          id: row.url,
          accountId: parsed.accountId,
          name: folderDisplayName(parsed.path),
          path: parsed.path,
          role,
          unreadCount: Number(row.unreadCount ?? 0),
          totalCount: Number(row.totalCount ?? 0),
        });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** Labels a folder message with the day it belongs to and its time. */
export function formatRowTime(dateMs: number): { readonly group: string; readonly time: string } {
  const date = new Date(dateMs);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return { group: "Today", time: `${hh}:${mm}` };
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return { group: "Yesterday", time: `${hh}:${mm}` };
  const label = date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return { group: label, time: `${hh}:${mm}` };
}

interface FolderQueryFilter {
  readonly role: MailFolderKind;
  readonly accountId?: string | undefined;
  readonly folderId?: string | undefined;
  readonly enabledAccountIds?: ReadonlySet<string> | undefined;
}

function matchesFolderQuery(url: string, filter: FolderQueryFilter): boolean {
  const parsed = parseMailboxUrl(url);
  if (parsed === undefined) return false;
  if (filter.enabledAccountIds !== undefined && !filter.enabledAccountIds.has(parsed.accountId)) {
    return false;
  }
  if (filter.folderId !== undefined) return url === filter.folderId;
  if (filter.accountId !== undefined && parsed.accountId !== filter.accountId) return false;
  return classifyMailboxRole(parsed.path) === filter.role;
}

function mapFolderMessageRow(
  row: FolderMessageRow,
  accountLabels: ReadonlyMap<string, string>,
): InboxItemView | undefined {
  const parsed = parseMailboxUrl(row.mailboxUrl);
  if (parsed === undefined) return undefined;
  const senderName =
    decodeMimeHeaderWord(row.senderName.trim()) || row.senderEmail.trim() || "Unknown";
  const subject = decodeMimeHeaderWord(row.subject);
  const meta = personMeta(row.senderEmail, senderName, false);
  const dateMs = row.dateReceived > 1e11 ? row.dateReceived : row.dateReceived * 1000;
  const { group, time } = formatRowTime(dateMs);
  return {
    id: `folder-row-${String(row.rowId)}`,
    kind: "mail",
    source: "mail",
    accountId: parsed.accountId,
    account: accountLabels.get(parsed.accountId) ?? parsed.rawAccount,
    group,
    sender: senderName,
    senderEmail: row.senderEmail.trim() || undefined,
    title: subject || "(no subject)",
    snippet: row.summary || subject || "(no preview)",
    time,
    arrivedAt: dateMs,
    initials: meta.initials,
    tint: meta.tint as AvatarTint,
    unread: row.read === 0,
    flagged: row.flagged === 1,
    rev: 1,
  };
}

function queryFolderMessages(
  db: DatabaseSync,
  mbIds: ReadonlyArray<number>,
  limit: number,
): Array<FolderMessageRow> {
  const placeholders = mbIds.map(() => "?").join(", ");
  if (hasLabelsTable(db)) {
    return sqlAll<FolderMessageRow>(
      db,
      `SELECT m.ROWID AS rowId, m.date_received AS dateReceived, m.read, m.flagged,
              COALESCE(lmb.url, mb.url) AS mailboxUrl,
              coalesce(a.address, '') AS senderEmail,
              coalesce(nullif(trim(a.comment), ''), nullif(trim(a.address), ''), 'Unknown') AS senderName,
              coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary
       FROM (
         SELECT m.ROWID AS msg_id, m.mailbox AS matched_mb
         FROM messages m
         WHERE m.deleted = 0 AND m.mailbox IN (${placeholders})
         UNION
         SELECT m.ROWID AS msg_id, l.mailbox_id AS matched_mb
         FROM labels l
         JOIN messages m ON m.ROWID = l.message_id
         WHERE m.deleted = 0 AND l.mailbox_id IN (${placeholders})
       ) matched
       JOIN messages m ON m.ROWID = matched.msg_id
       JOIN mailboxes mb ON mb.ROWID = m.mailbox
       LEFT JOIN mailboxes lmb ON lmb.ROWID = matched.matched_mb
       LEFT JOIN addresses a ON a.ROWID = m.sender
       LEFT JOIN subjects s ON s.ROWID = m.subject
       LEFT JOIN summaries sum ON sum.ROWID = m.summary
       GROUP BY m.ROWID
       ORDER BY m.date_received DESC
       LIMIT ?`,
      ...mbIds,
      ...mbIds,
      limit,
    );
  }
  return sqlAll<FolderMessageRow>(
    db,
    `SELECT m.ROWID AS rowId, m.date_received AS dateReceived, m.read, m.flagged,
            mb.url AS mailboxUrl,
            coalesce(a.address, '') AS senderEmail,
            coalesce(nullif(trim(a.comment), ''), nullif(trim(a.address), ''), 'Unknown') AS senderName,
            coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary
     FROM messages m
     JOIN mailboxes mb ON mb.ROWID = m.mailbox
     LEFT JOIN addresses a ON a.ROWID = m.sender
     LEFT JOIN subjects s ON s.ROWID = m.subject
     LEFT JOIN summaries sum ON sum.ROWID = m.summary
     WHERE m.deleted = 0 AND m.mailbox IN (${placeholders})
     ORDER BY m.date_received DESC
     LIMIT ?`,
    ...mbIds,
    limit,
  );
}

/** Reads messages directly from a live Apple Mail folder role or specific mailbox URL. */
export function readMailFolderItems(options: {
  readonly role: MailFolderKind;
  readonly accountId?: string | undefined;
  readonly folderId?: string | undefined;
  readonly enabledAccountIds?: ReadonlySet<string> | undefined;
  readonly accountLabels: ReadonlyMap<string, string>;
  readonly mailRoot?: string | undefined;
  readonly limit?: number | undefined;
}): Array<InboxItemView> {
  if (options.enabledAccountIds !== undefined && options.enabledAccountIds.size === 0) return [];
  try {
    const found = findEnvelopeIndex(options.mailRoot);
    if (found === undefined) return [];
    const db = new DatabaseSync(found.indexPath, { readOnly: true, timeout: 2000 });
    try {
      const mailboxes = sqlAll<{ readonly rowId: number; readonly url: string }>(
        db,
        `SELECT ROWID AS rowId, url FROM mailboxes WHERE url IS NOT NULL`,
      ).filter((mb) => matchesFolderQuery(mb.url, options));
      if (mailboxes.length === 0) return [];
      const rows = queryFolderMessages(
        db,
        mailboxes.map((mb) => mb.rowId),
        options.limit ?? 150,
      );
      return rows.flatMap((row) => {
        const mapped = mapFolderMessageRow(row, options.accountLabels);
        return mapped !== undefined ? [mapped] : [];
      });
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}
