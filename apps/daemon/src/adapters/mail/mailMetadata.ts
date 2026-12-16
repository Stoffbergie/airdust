// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import {
  decodeAccountsPlistValue,
  extractEmailAliasAddresses,
  extractPlistEmails,
} from "./appleAccountsPlist.ts";
import { decodeUrlSegment } from "./envelopeReader.ts";

/** Full non-deleted and inbox-active message ROWID sets from Apple Mail's `Envelope Index`. */
export interface MailMembershipSets {
  readonly activeRowIds: ReadonlySet<string>;
  readonly inboxRowIds: ReadonlySet<string>;
}

/** One discovered Apple Mail account resolved against macOS `Accounts4.sqlite`. */
export interface ResolvedAppleMailAccount {
  readonly accountId: string;
  readonly rawSegment: string;
  readonly email: string;
  readonly displayName: string;
  readonly isPersonal: boolean | undefined;
}

interface Accounts4Row {
  readonly pk: number;
  readonly identifier: string | null;
  readonly type: string | null;
  readonly description: string | null;
  readonly username: string | null;
  readonly parentPk: number | null;
  readonly parentType: string | null;
  readonly parentDescription: string | null;
  readonly parentUsername: string | null;
}

interface Accounts4Entry {
  readonly email: string;
  readonly displayName: string;
  readonly isIcloud: boolean;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readPropertyValue(db: DatabaseSync, owners: ReadonlyArray<number>, key: string): unknown {
  const stmt = db.prepare(
    "SELECT ZVALUE AS value FROM ZACCOUNTPROPERTY WHERE ZOWNER = ? AND ZKEY = ?",
  );
  for (const owner of owners) {
    const row = stmt.get(owner, key) as { readonly value?: unknown } | undefined;
    if (row?.value !== undefined && row.value !== null) {
      return decodeAccountsPlistValue(row.value);
    }
  }
  return null;
}

function resolveEmailFromProperties(
  db: DatabaseSync,
  row: Accounts4Row,
  isIcloud: boolean,
): string | null {
  const owners = row.parentPk !== null ? [row.pk, row.parentPk] : [row.pk];
  const aliasEmails = extractEmailAliasAddresses(readPropertyValue(db, owners, "EmailAliases"));
  if (aliasEmails[0] !== undefined) return aliasEmails[0];
  const keys = isIcloud ? ["appleIDAliases"] : ["IdentityEmailAddress", "DAAccountEmailAddress"];
  for (const key of keys) {
    const found = extractPlistEmails(readPropertyValue(db, owners, key));
    if (found[0] !== undefined) return found[0];
  }
  const direct = [row.username, row.parentUsername, row.description, row.parentDescription];
  for (const cand of direct) {
    const trimmed = cand?.trim() ?? "";
    if (EMAIL_RE.test(trimmed)) return trimmed;
  }
  return null;
}

function toAccounts4Entry(
  db: DatabaseSync,
  row: Accounts4Row,
): { readonly key: string; readonly entry: Accounts4Entry } | null {
  const id = row.identifier?.trim();
  if (!id) return null;
  const isIcloud =
    row.parentType === "com.apple.account.AppleAccount" ||
    row.type === "com.apple.account.AppleAccount";
  const email = resolveEmailFromProperties(db, row, isIcloud);
  const rawDesc = row.description?.trim() || row.parentDescription?.trim() || "";
  const displayName = rawDesc.length > 0 && !UUID_RE.test(rawDesc) ? rawDesc : (email ?? id);
  if (email === null && UUID_RE.test(displayName)) return null;
  return { key: id.toUpperCase(), entry: { email: email ?? displayName, displayName, isIcloud } };
}

function readAccounts4Map(accountsDbPath: string): Map<string, Accounts4Entry> {
  const out = new Map<string, Accounts4Entry>();
  if (!NodeFS.existsSync(accountsDbPath)) return out;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(accountsDbPath, { readOnly: true, timeout: 1000 });
    const rows = sqlAll<Accounts4Row>(
      db,
      `SELECT a.Z_PK AS pk, a.ZIDENTIFIER AS identifier, t.ZIDENTIFIER AS type,
              a.ZACCOUNTDESCRIPTION AS description, a.ZUSERNAME AS username,
              p.Z_PK AS parentPk, pt.ZIDENTIFIER AS parentType,
              p.ZACCOUNTDESCRIPTION AS parentDescription, p.ZUSERNAME AS parentUsername
       FROM ZACCOUNT a
       LEFT JOIN ZACCOUNTTYPE t ON t.Z_PK = a.ZACCOUNTTYPE
       LEFT JOIN ZACCOUNT p ON p.Z_PK = a.ZPARENTACCOUNT
       LEFT JOIN ZACCOUNTTYPE pt ON pt.Z_PK = p.ZACCOUNTTYPE
       WHERE a.ZIDENTIFIER IS NOT NULL`,
    );
    for (const row of rows) {
      const mapped = toAccounts4Entry(db, row);
      if (mapped !== null) out.set(mapped.key, mapped.entry);
    }
  } catch {
    return out;
  } finally {
    db?.close();
  }
  return out;
}

function inferEmailFromEnvelopeIndex(db: DatabaseSync, rawSegment: string): string | null {
  try {
    const hasRecipients =
      db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'recipients'`)
        .get() !== undefined;
    if (hasRecipients) {
      const row = sqlGet<{ readonly addr: string }>(
        db,
        `SELECT a.address AS addr, COUNT(*) AS cnt
         FROM messages m
         JOIN mailboxes mb ON mb.ROWID = m.mailbox
         JOIN recipients r ON r.message = m.ROWID
         JOIN addresses a ON a.ROWID = r.address
         WHERE mb.url LIKE ? AND m.deleted = 0 AND a.address LIKE '%@%'
         GROUP BY lower(a.address)
         ORDER BY cnt DESC
         LIMIT 1`,
        `%://${rawSegment}/%`,
      );
      if (row?.addr !== undefined && EMAIL_RE.test(row.addr.trim())) {
        return row.addr.trim();
      }
    }
    const sentRow = sqlGet<{ readonly addr: string }>(
      db,
      `SELECT a.address AS addr, COUNT(*) AS cnt
       FROM messages m
       JOIN mailboxes mb ON mb.ROWID = m.mailbox
       JOIN addresses a ON a.ROWID = m.sender
       WHERE mb.url LIKE ? AND lower(mb.url) LIKE '%sent%' AND m.deleted = 0 AND a.address LIKE '%@%'
       GROUP BY lower(a.address)
       ORDER BY cnt DESC
       LIMIT 1`,
      `%://${rawSegment}/%`,
    );
    if (sentRow?.addr !== undefined && EMAIL_RE.test(sentRow.addr.trim())) {
      return sentRow.addr.trim();
    }
  } catch {
    return null;
  }
  return null;
}

function buildDiscoveredAccount(
  db: DatabaseSync,
  rawSegment: string,
  accounts4: ReadonlyMap<string, Accounts4Entry>,
): ResolvedAppleMailAccount {
  const accountId = rawSegment.includes("@")
    ? `mail:${rawSegment.toLowerCase()}`
    : `mail:uuid:${rawSegment}`;
  const resolved = accounts4.get(rawSegment.toUpperCase());
  const inferred =
    resolved === undefined && UUID_RE.test(rawSegment)
      ? inferEmailFromEnvelopeIndex(db, rawSegment)
      : null;
  const email = resolved?.email ?? inferred ?? rawSegment;
  return {
    accountId,
    rawSegment,
    email,
    displayName: resolved?.displayName ?? email,
    isPersonal: resolved?.isIcloud === true ? true : undefined,
  };
}

/**
 * Discovers every Apple Mail account present in `Envelope Index`'s `mailboxes` table and resolves
 * UUID identifiers to real email addresses and display names via `Accounts4.sqlite` and
 * recipients.
 */
export function discoverAppleMailAccounts(
  indexPath: string,
  accountsDbPath = NodePath.join(NodeOS.homedir(), "Library", "Accounts", "Accounts4.sqlite"),
): Map<string, ResolvedAppleMailAccount> {
  const result = new Map<string, ResolvedAppleMailAccount>();
  const accounts4 = readAccounts4Map(accountsDbPath);
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 2000 });
  try {
    const rows = sqlAll<{ readonly url: string }>(
      db,
      `SELECT DISTINCT url FROM mailboxes WHERE url IS NOT NULL`,
    );
    for (const row of rows) {
      const match = /^([a-z0-9+.-]+):\/\/([^/]+)\//i.exec(row.url);
      if (match?.[1] === undefined || match[2] === undefined) continue;
      if (match[1].toLowerCase() === "local") continue;
      const rawSegment = decodeUrlSegment(match[2]);
      const accountId = rawSegment.includes("@")
        ? `mail:${rawSegment.toLowerCase()}`
        : `mail:uuid:${rawSegment}`;
      if (result.has(accountId)) continue;
      result.set(accountId, buildDiscoveredAccount(db, rawSegment, accounts4));
    }
  } finally {
    db.close();
  }
  return result;
}

const INBOX_PATH_RE = /(?:^|\/)inbox(?:\.mbox)?$/i;
const PURGED_MAILBOX_PATTERN =
  /(?:^|\/)(?:\[gmail\]\/)?(?:trash|deleted messages|deleted items|bin|junk|spam|bulk|junk email|drafts?)(?:\.mbox)?$/i;

function collectMailboxGroups(db: DatabaseSync): {
  readonly survivingIds: Array<number>;
  readonly inboxIds: Array<number>;
} {
  const survivingIds: Array<number> = [];
  const inboxIds: Array<number> = [];
  for (const mb of sqlAll<{ readonly id: number; readonly url: string }>(
    db,
    `SELECT ROWID AS id, url FROM mailboxes WHERE url IS NOT NULL`,
  )) {
    const m = /^([a-z0-9+.-]+):\/\/([^/]+)\/(.+)$/i.exec(mb.url);
    if (m?.[1] === undefined || m[3] === undefined || m[1].toLowerCase() === "local") continue;
    const decodedPath = decodeUrlSegment(m[3]);
    if (PURGED_MAILBOX_PATTERN.test(decodedPath)) continue;
    const mbId = Math.trunc(mb.id);
    survivingIds.push(mbId);
    if (INBOX_PATH_RE.test(decodedPath)) inboxIds.push(mbId);
  }
  return { survivingIds, inboxIds };
}

/** Reads full non-deleted surviving mail and inbox-active ROWID sets from `Envelope Index`. */
export function readActiveMailMembership(indexPath: string): MailMembershipSets {
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 2000 });
  try {
    const { survivingIds, inboxIds } = collectMailboxGroups(db);
    const activeRowIds = new Set<string>();
    const inboxRowIds = new Set<string>();
    if (survivingIds.length === 0) return { activeRowIds, inboxRowIds };
    for (const row of sqlAll<{ readonly rowId: number }>(
      db,
      `SELECT ROWID AS rowId FROM messages WHERE deleted = 0 AND mailbox IN (${survivingIds.join(",")})`,
    )) {
      activeRowIds.add(String(row.rowId));
    }
    if (inboxIds.length === 0) return { activeRowIds, inboxRowIds };
    const inboxIdList = inboxIds.join(",");
    const addInbox = (rows: ReadonlyArray<{ readonly rowId: number }>) => {
      for (const row of rows) {
        const idStr = String(row.rowId);
        if (activeRowIds.has(idStr)) inboxRowIds.add(idStr);
      }
    };
    addInbox(
      sqlAll<{ readonly rowId: number }>(
        db,
        `SELECT ROWID AS rowId FROM messages WHERE deleted = 0 AND mailbox IN (${inboxIdList})`,
      ),
    );
    const hasLabels =
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'labels'`).get() !==
      undefined;
    if (hasLabels) {
      addInbox(
        sqlAll<{ readonly rowId: number }>(
          db,
          `SELECT m.ROWID AS rowId FROM labels l JOIN messages m ON m.ROWID = l.message_id
           WHERE m.deleted = 0 AND l.mailbox_id IN (${inboxIdList})`,
        ),
      );
    }
    return { activeRowIds, inboxRowIds };
  } finally {
    db.close();
  }
}
