import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, NewChatChannelOption, NewChatDirectoryView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { FROM_APP_FLAG, readAuthorId } from "./chatAuthorId.ts";
import {
  type AccountPerson,
  mergePeopleAcrossAccounts,
  type NewChatPresence,
  pickStrongerPresence,
} from "./newChatPeople.ts";
import { readLatestPresence } from "./peoplePresence.ts";
import { readPictureUrls, toPersonKey } from "./personPictures.ts";
import { sqlAll } from "./queryRows.ts";
import { isUnnamedChat } from "./unnamedChat.ts";

interface ChatAccountRow {
  readonly id: string;
  readonly source: "teams" | "slack";
  readonly label: string;
  readonly display_name: string;
}

interface DirectMessagePersonRow {
  readonly dm_id: string;
  readonly person_key: string;
  readonly name: string;
  readonly initials: string | null;
  readonly tint: string | null;
  readonly avatar_url: string | null;
  readonly presence: string | null;
  readonly last_ms: number | null;
}

function readEnabledChatAccounts(db: DatabaseSync): ReadonlyArray<ChatAccountRow> {
  return sqlAll<ChatAccountRow>(
    db,
    `SELECT id, source, label, display_name FROM accounts
     WHERE source IN ('teams', 'slack') AND enabled = 1
     ORDER BY CASE source WHEN 'teams' THEN 0 ELSE 1 END, id ASC`,
  );
}

function normalizeEmail(value: string | null | undefined): string | undefined {
  const clean = value?.trim().toLowerCase() ?? "";
  return clean.includes("@") ? clean : undefined;
}

function addKnownAccountPeople(
  db: DatabaseSync,
  account: ChatAccountRow,
  findPicture: (accountId: string, personId: string) => string | undefined,
  byKey: Map<string, AccountPerson>,
): void {
  const workspaceName = account.label || account.display_name;
  const rows = sqlAll<{
    readonly person_key: string;
    readonly name: string;
    readonly email: string;
  }>(
    db,
    `SELECT person_key, name, email FROM chat_people
     WHERE account_id = ? AND is_self = 0 AND is_bot = 0 AND name != ''`,
    account.id,
  );
  for (const row of rows) {
    const key = toPersonKey(row.person_key);
    const visual = buildSenderVisual(row.name);
    const presence = readLatestPresence({ accountId: account.id, personId: key }, undefined);
    byKey.set(key, {
      accountId: account.id,
      source: account.source,
      workspaceName,
      personId: key,
      name: row.name,
      email: normalizeEmail(row.email),
      initials: visual.initials,
      tint: visual.tint,
      avatarUrl: findPicture(account.id, key),
      presence: presence ?? "unknown",
      lastMs: 0,
    });
  }
}

function buildDmVisual(row: DirectMessagePersonRow, avatarUrl: string | undefined) {
  const visual = buildSenderVisual(row.name);
  return {
    initials: row.initials || visual.initials,
    tint: (row.tint as AvatarTint | null) ?? visual.tint,
    avatarUrl: row.avatar_url ?? avatarUrl,
  };
}

function buildDirectMessagePerson(
  account: ChatAccountRow,
  row: DirectMessagePersonRow,
  existing: AccountPerson | undefined,
  avatarUrl: string | undefined,
): AccountPerson {
  const key = toPersonKey(row.person_key);
  const live = readLatestPresence({ accountId: account.id, personId: key }, row.dm_id);
  const presence = live ?? ((row.presence ?? "unknown") as NewChatPresence);
  const dmVisual = buildDmVisual(row, avatarUrl);
  return {
    accountId: account.id,
    source: account.source,
    workspaceName: account.label || account.display_name,
    personId: key,
    name: existing?.name || row.name,
    email: existing?.email ?? normalizeEmail(row.person_key),
    initials: existing?.initials ?? dmVisual.initials,
    tint: existing?.tint ?? dmVisual.tint,
    avatarUrl: existing?.avatarUrl ?? dmVisual.avatarUrl,
    presence: pickStrongerPresence(existing?.presence ?? "unknown", presence),
    dmId: row.dm_id,
    lastMs: Math.max(existing?.lastMs ?? 0, row.last_ms ?? 0),
  };
}

function mergeDirectMessagePeople(
  db: DatabaseSync,
  account: ChatAccountRow,
  findPicture: (accountId: string, personId: string) => string | undefined,
  byKey: Map<string, AccountPerson>,
): void {
  const rows = sqlAll<DirectMessagePersonRow>(
    db,
    `SELECT c.id AS dm_id, lower(e.value_norm) AS person_key,
            COALESCE(NULLIF(e.display_name, ''), c.name) AS name,
            e.initials, e.tint, e.avatar_url, e.presence,
            COALESCE(
              (SELECT MAX(i.created_at) FROM items i WHERE i.container_id = c.id),
              NULLIF(json_extract(c.meta_json, '$.latestMs'), 0), 0
            ) AS last_ms
     FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE e.account_id = ? AND c.kind = 'dm'
       AND (e.value_norm != c.external_id OR c.external_id LIKE '%@unq.gbl.spaces')`,
    account.id,
  );
  for (const row of rows) {
    if (row.name.length === 0 || isUnnamedChat(row.name)) continue;
    const key = toPersonKey(row.person_key);
    byKey.set(
      key,
      buildDirectMessagePerson(account, row, byKey.get(key), findPicture(account.id, key)),
    );
  }
}

function findMatchingKey(
  byKey: ReadonlyMap<string, AccountPerson>,
  email: string | undefined,
  name: string,
): string | undefined {
  const lowerName = name.toLowerCase();
  for (const [key, person] of byKey) {
    if (email !== undefined && person.email === email) return key;
    if (person.name.toLowerCase() === lowerName) return key;
  }
  return undefined;
}

interface SenderRow {
  readonly sender_subject_id: string;
  readonly flags_mask: number;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly sender_initials: string | null;
  readonly sender_tint: string | null;
  readonly sender_avatar_url: string | null;
  readonly last_ms: number;
}

function buildSenderPerson(
  account: ChatAccountRow,
  row: SenderRow,
  personId: string,
  email: string | undefined,
): AccountPerson {
  const visual = buildSenderVisual(row.sender_name);
  return {
    accountId: account.id,
    source: account.source,
    workspaceName: account.label || account.display_name,
    personId,
    name: row.sender_name,
    email,
    initials: row.sender_initials || visual.initials,
    tint: (row.sender_tint as AvatarTint | null) ?? visual.tint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    presence: "unknown",
    lastMs: row.last_ms,
  };
}

function mergeSenderRow(
  account: ChatAccountRow,
  row: SenderRow,
  byKey: Map<string, AccountPerson>,
): void {
  const email = normalizeEmail(row.sender_email);
  const authorId = readAuthorId({
    account_id: account.id,
    sender_subject_id: row.sender_subject_id,
    is_self: 0,
    flags_mask: row.flags_mask,
  });
  const directMatch = authorId !== undefined && byKey.has(authorId) ? authorId : undefined;
  const matched = directMatch ?? findMatchingKey(byKey, email, row.sender_name);
  if (matched !== undefined) {
    const current = byKey.get(matched);
    if (current === undefined) return;
    byKey.set(matched, {
      ...current,
      email: current.email ?? email,
      avatarUrl: current.avatarUrl ?? row.sender_avatar_url ?? undefined,
      lastMs: Math.max(current.lastMs, row.last_ms),
    });
    return;
  }
  if (authorId === undefined) return;
  byKey.set(authorId, buildSenderPerson(account, row, authorId, email));
}

function mergeSenderPeople(
  db: DatabaseSync,
  account: ChatAccountRow,
  byKey: Map<string, AccountPerson>,
): void {
  const rows = sqlAll<SenderRow>(
    db,
    `SELECT sender_subject_id, flags_mask, sender_name, sender_email, sender_initials,
            sender_tint, sender_avatar_url, MAX(created_at) AS last_ms
     FROM items
     WHERE account_id = ? AND source IN ('teams', 'slack')
       AND (flags_mask & 8) = 0 AND (flags_mask & ${String(FROM_APP_FLAG)}) = 0
       AND sender_name != ''
     GROUP BY COALESCE(NULLIF(lower(sender_subject_id), ''), lower(sender_name))`,
    account.id,
  );
  for (const row of rows) mergeSenderRow(account, row, byKey);
}

function readNewChatChannels(db: DatabaseSync): Array<NewChatChannelOption> {
  const rows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly source: "teams" | "slack";
    readonly workspace_name: string;
    readonly name: string;
    readonly member_count: number;
    readonly is_group: number;
  }>(
    db,
    `SELECT c.id, c.account_id, c.source, c.workspace_name, c.name, c.member_count,
            CASE WHEN c.kind = 'dm' AND e.value_norm = c.external_id
              AND c.external_id NOT LIKE '%@unq.gbl.spaces' THEN 1 ELSE 0 END AS is_group
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.is_included = 1 AND c.source IN ('teams', 'slack')
       AND (c.kind = 'channel' OR (c.kind = 'dm' AND e.value_norm = c.external_id
            AND c.external_id NOT LIKE '%@unq.gbl.spaces'))
     ORDER BY CASE c.source WHEN 'teams' THEN 0 ELSE 1 END, c.name ASC`,
  );
  const memberRows = sqlAll<{ readonly container_id: string; readonly person_key: string }>(
    db,
    `SELECT m.container_id, m.person_key FROM chat_members m
     JOIN containers c ON c.id = m.container_id AND c.is_included = 1
       AND json_extract(c.meta_json, '$.hasAllMembers') = 1
     LEFT JOIN chat_people p ON p.account_id = c.account_id AND p.person_key = m.person_key
     WHERE IFNULL(p.is_self, 0) = 0 AND IFNULL(p.is_bot, 0) = 0`,
  );
  const membersByContainer = new Map<string, Array<string>>();
  for (const row of memberRows) {
    const list = membersByContainer.get(row.container_id);
    if (list === undefined) membersByContainer.set(row.container_id, [row.person_key]);
    else list.push(row.person_key);
  }
  return rows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    source: row.source,
    workspaceName: row.workspace_name,
    name: row.name,
    isGroup: row.is_group === 1,
    memberCount: Math.max(row.member_count, (membersByContainer.get(row.id)?.length ?? 0) + 1),
    memberPersonIds: membersByContainer.get(row.id) ?? [],
  }));
}

/** Lists everyone and every channel or group chat that New chat can open or message. */
export function queryNewChatDirectory(db: DatabaseSync): NewChatDirectoryView {
  const findPicture = readPictureUrls(db);
  const entries: Array<AccountPerson> = [];
  for (const account of readEnabledChatAccounts(db)) {
    const byKey = new Map<string, AccountPerson>();
    addKnownAccountPeople(db, account, findPicture, byKey);
    mergeDirectMessagePeople(db, account, findPicture, byKey);
    mergeSenderPeople(db, account, byKey);
    entries.push(...byKey.values());
  }
  return {
    people: mergePeopleAcrossAccounts(entries),
    channels: readNewChatChannels(db),
  };
}
