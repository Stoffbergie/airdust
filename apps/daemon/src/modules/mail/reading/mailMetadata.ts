// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { MailProvider } from "@airdust/contracts";

import { hasTable, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { readMailboxCatalog } from "../sync/envelopeReader.ts";
import { decodeUrlSegment } from "../sync/mailPaths.ts";
import {
  decodeAccountsPlistValue,
  extractEmailAliasAddresses,
  extractPlistEmails,
} from "./appleAccountsPlist.ts";
import { findProviderByMailbox, findProviderByType } from "./mailProvider.ts";

/** One discovered Apple Mail account resolved against macOS `Accounts4.sqlite`. */
export interface ResolvedAppleMailAccount {
  readonly accountId: string;
  readonly rawSegment: string;
  readonly email: string;
  /** Whether `email` is only the address most mail goes to, which can be a list or someone else. */
  readonly isEmailGuessed: boolean;
  /** Other addresses mail to this account can be sent to, unless macOS's list was not readable. */
  readonly aliases: ReadonlyArray<string> | undefined;
  readonly displayName: string;
  readonly isPersonal: boolean | undefined;
  readonly provider: MailProvider | undefined;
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
  readonly email: string | undefined;
  readonly aliases: ReadonlyArray<string>;
  readonly names: ReadonlyArray<string>;
  readonly login: string | undefined;
  readonly provider: MailProvider | undefined;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
/** Names macOS gives an account by itself, which do not tell two accounts apart. */
const PROVIDER_NAME_RE =
  /^(?:microsoft )?(?:exchange|office ?365|outlook(?:\.com)?|hotmail|google|gmail|icloud|yahoo!?|aol)$/i;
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

/** Finds the address an account sends from, and every address it can receive mail at. */
function readAccountAddresses(
  db: DatabaseSync,
  row: Accounts4Row,
  isIcloud: boolean,
): { readonly email: string | undefined; readonly aliases: ReadonlyArray<string> } {
  const owners = row.parentPk !== null ? [row.pk, row.parentPk] : [row.pk];
  const aliases = readPropertyValue(db, owners, "EmailAliases");
  const keys = isIcloud ? ["appleIDAliases"] : ["IdentityEmailAddress", "DAAccountEmailAddress"];
  const sending = [
    ...extractEmailAliasAddresses(aliases),
    ...keys.flatMap((key) => extractPlistEmails(readPropertyValue(db, owners, key))),
  ];
  const direct = [row.username, row.parentUsername, row.description, row.parentDescription]
    .map((candidate) => candidate?.trim() ?? "")
    .filter((candidate) => EMAIL_RE.test(candidate));
  const known = sending.length > 0 ? sending : direct.slice(0, 1);
  const every = [...known, ...extractEmailAliasAddresses(aliases, true)];
  return { email: known[0], aliases: [...new Set(every)] };
}

function isUsableName(name: string): boolean {
  return name.length > 0 && !UUID_RE.test(name);
}

function toAccounts4Entry(
  db: DatabaseSync,
  row: Accounts4Row,
): { readonly key: string; readonly entry: Accounts4Entry } | null {
  const id = row.identifier?.trim();
  if (!id) return null;
  const provider = findProviderByType(row.parentType) ?? findProviderByType(row.type);
  const { email, aliases } = readAccountAddresses(db, row, provider === "icloud");
  const [name = "", parentName = "", ownLogin = "", parentLogin = ""] = [
    row.description,
    row.parentDescription,
    row.username,
    row.parentUsername,
  ].map((value) => value?.trim() ?? "");
  const isLogin = parentName.toLowerCase() === parentLogin.toLowerCase();
  const names = [name, isLogin ? "" : parentName].filter(isUsableName);
  const login = [ownLogin, parentLogin].find(isUsableName);
  if (email === undefined && names.length === 0 && login === undefined) return null;
  return { key: id.toUpperCase(), entry: { email, aliases, names, login, provider } };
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

const ADDRESS_SAMPLE_SIZE = 300;

const SENT_MAILBOX_NAME = /^sent(?: (?:messages|items|mail))?$/i;

/** Finds the address seen most often in the newest messages of some mailboxes. */
function mostCommonAddress(
  db: DatabaseSync,
  mailboxIds: ReadonlyArray<number>,
  addressJoin: string,
): string | undefined {
  const row = sqlGet<{ readonly addr: string }>(
    db,
    `SELECT a.address AS addr
     FROM (SELECT ROWID, sender FROM messages
           WHERE deleted = 0 AND mailbox IN (${mailboxIds.join(",")})
           ORDER BY ROWID DESC LIMIT ${String(ADDRESS_SAMPLE_SIZE)}) m
     ${addressJoin}
     WHERE a.address LIKE '%@%'
     GROUP BY lower(a.address) ORDER BY count(*) DESC LIMIT 1`,
  );
  const address = row?.addr.trim();
  return address !== undefined && EMAIL_RE.test(address) ? address : undefined;
}

/**
 * Finds the address of an account in its messages: the one its sent mail comes from or, for an
 * account macOS does not list, the one most mail goes to.
 */
function inferEmailFromEnvelopeIndex(
  db: DatabaseSync,
  accountId: string,
  isListed: boolean,
): { readonly address: string | undefined; readonly isGuessed: boolean } {
  const mailboxes = readMailboxCatalog(db).filter((mailbox) => mailbox.accountId === accountId);
  const sent = mailboxes.filter(
    ({ role, path }) => role === "sent" || SENT_MAILBOX_NAME.test(path.at(-1) ?? ""),
  );
  const sender = mostCommonAddress(
    db,
    sent.map((mailbox) => mailbox.rowId),
    `JOIN addresses a ON a.ROWID = m.sender`,
  );
  if (sender !== undefined || isListed || !hasTable(db, "recipients")) {
    return { address: sender, isGuessed: false };
  }
  const receiver = mostCommonAddress(
    db,
    mailboxes.map((mailbox) => mailbox.rowId),
    `JOIN recipients r ON r.message = m.ROWID JOIN addresses a ON a.ROWID = r.address`,
  );
  return { address: receiver, isGuessed: receiver !== undefined };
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
    resolved?.email === undefined && UUID_RE.test(rawSegment)
      ? inferEmailFromEnvelopeIndex(db, accountId, resolved !== undefined)
      : undefined;
  const address = resolved?.email ?? inferred?.address;
  const names = resolved?.names ?? [];
  const chosenName = names.find((name) => !PROVIDER_NAME_RE.test(name));
  const email = address ?? chosenName ?? resolved?.login ?? names[0] ?? rawSegment;
  return {
    accountId,
    rawSegment,
    email,
    isEmailGuessed: inferred?.isGuessed === true,
    aliases: resolved?.aliases,
    displayName: chosenName ?? email,
    isPersonal: resolved?.provider === "icloud" ? true : undefined,
    provider: resolved?.provider,
  };
}

/**
 * Discovers every Apple Mail account present in `Envelope Index`'s `mailboxes` table and resolves
 * UUID identifiers to real email addresses and display names via `Accounts4.sqlite` and
 * recipients.
 */
export function discoverAppleMailAccounts(
  db: DatabaseSync,
  accountsDbPath = NodePath.join(NodeOS.homedir(), "Library", "Accounts", "Accounts4.sqlite"),
): Map<string, ResolvedAppleMailAccount> {
  const result = new Map<string, ResolvedAppleMailAccount>();
  const accounts4 = readAccounts4Map(accountsDbPath);
  const rows = sqlAll<{ readonly url: string }>(
    db,
    `SELECT DISTINCT url FROM mailboxes WHERE url IS NOT NULL`,
  );
  const catalog = readMailboxCatalog(db);
  for (const row of rows) {
    const match = /^([a-z0-9+.-]+):\/\/([^/]+)\//i.exec(row.url);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    if (match[1].toLowerCase() === "local") continue;
    const rawSegment = decodeUrlSegment(match[2]);
    const accountId = rawSegment.includes("@")
      ? `mail:${rawSegment.toLowerCase()}`
      : `mail:uuid:${rawSegment}`;
    if (result.has(accountId)) continue;
    const account = buildDiscoveredAccount(db, rawSegment, accounts4);
    const provider =
      account.provider ??
      findProviderByMailbox({
        mailboxes: catalog.filter((mailbox) => mailbox.accountId === accountId),
        scheme: match[1].toLowerCase(),
        ownAddress: account.isEmailGuessed ? undefined : account.email,
      });
    result.set(accountId, { ...account, provider });
  }
  return result;
}
