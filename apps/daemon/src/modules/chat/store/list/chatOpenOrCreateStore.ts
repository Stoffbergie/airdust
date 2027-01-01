import type { ChatSourceId, OpenOrCreateChatResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { findChatAppOf } from "../../../appModules.ts";
import { toPersonKey } from "../../../people/store/personPictures.ts";
import { CHAT_SOURCES_SQL } from "../chatSourcesSql.ts";
import { FROM_APP_FLAG } from "../messages/chatAuthorId.ts";

const PERSON_KEY_BY_SOURCE: Record<ChatSourceId, RegExp> = {
  teams: /^8:/,
  slack: /^[uw][a-z0-9]+$/,
  whatsapp: /@(?:s\.whatsapp\.net|lid)$/,
};

export interface EnabledChatAccount {
  readonly id: string;
  readonly source: ChatSourceId;
  readonly label: string;
  readonly display_name: string;
}

export interface GroupDmRow {
  readonly id: string;
  readonly external_id: string;
  readonly has_all: number;
  readonly workspace_team_id: string | null;
}

export function hasEnabledChatAccount(store: StoreDb, accountId: string): boolean {
  return (
    sqlGet<{ readonly id: string }>(
      store.db,
      `SELECT id FROM accounts WHERE id = ? AND enabled = 1 AND source IN (${CHAT_SOURCES_SQL})`,
      accountId,
    ) !== undefined
  );
}

export function readChatAccount(store: StoreDb, accountId: string): EnabledChatAccount {
  const row = sqlGet<EnabledChatAccount>(
    store.db,
    `SELECT id, source, label, display_name FROM accounts
     WHERE id = ? AND enabled = 1 AND source IN (${CHAT_SOURCES_SQL})`,
    accountId,
  );
  if (row === undefined) throw new KnownFailure("Choose a connected chat account.");
  return row;
}

export function openExistingChannel(store: StoreDb, channelId: string): OpenOrCreateChatResult {
  const row = sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT c.id FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     WHERE c.id = ? AND c.is_included = 1 AND c.source IN (${CHAT_SOURCES_SQL})`,
    channelId,
  );
  if (row === undefined) throw new KnownFailure("That conversation is no longer available.");
  return { channelId: row.id, created: false };
}

function listAccountGroupDms(store: StoreDb, accountId: string): ReadonlyArray<GroupDmRow> {
  return sqlAll<GroupDmRow>(
    store.db,
    `SELECT c.id, c.external_id,
            CASE WHEN json_extract(c.meta_json, '$.hasAllMembers') = 1 THEN 1 ELSE 0 END AS has_all,
            json_extract(c.meta_json, '$.workspaceTeamId') AS workspace_team_id
     FROM containers c
     JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.account_id = ? AND c.kind = 'dm' AND c.is_included = 1
       AND e.value_norm = c.external_id AND c.external_id NOT LIKE '%@unq.gbl.spaces'`,
    accountId,
  );
}

export function resolveAccountSelfKey(
  store: StoreDb,
  account: Pick<EnabledChatAccount, "id" | "source">,
  driverSelfId?: string,
): string | undefined {
  const explicit = driverSelfId !== undefined ? toPersonKey(driverSelfId) : "";
  if (explicit.length > 0) return explicit;
  const stored = readSelfKey(store, account.id);
  if (stored !== undefined) return stored;
  const ownPart = account.id.toLowerCase().split(":").at(-1) ?? "";
  if (ownPart.length === 0) return undefined;
  return account.source === "teams" ? `8:orgid:${ownPart}` : ownPart;
}

export function readGroupMemberKeys(
  store: StoreDb,
  accountId: string,
  containerId: string,
  selfKey?: string,
): ReadonlyArray<string> {
  const normalizedSelf = selfKey !== undefined ? toPersonKey(selfKey) : "";
  return sqlAll<{ readonly person_key: string }>(
    store.db,
    `SELECT m.person_key FROM chat_members m
     LEFT JOIN chat_people p ON p.account_id = ? AND p.person_key = m.person_key
     WHERE m.container_id = ? AND IFNULL(p.is_self, 0) = 0 AND IFNULL(p.is_bot, 0) = 0`,
    accountId,
    containerId,
  )
    .map((row) => row.person_key)
    .filter((key) => key !== normalizedSelf);
}

export function matchesExactMembers(
  members: ReadonlyArray<string>,
  wanted: ReadonlySet<string>,
): boolean {
  return members.length === wanted.size && members.every((key) => wanted.has(key));
}

export function findExistingGroupDm(
  store: StoreDb,
  accountId: string,
  targetKeys: ReadonlyArray<string>,
  selfKey?: string,
): string | undefined {
  const wanted = new Set(targetKeys);
  for (const group of listAccountGroupDms(store, accountId)) {
    if (group.has_all !== 1) continue;
    if (matchesExactMembers(readGroupMemberKeys(store, accountId, group.id, selfKey), wanted)) {
      return group.id;
    }
  }
  return undefined;
}

function readSelfKey(store: StoreDb, accountId: string): string | undefined {
  return sqlGet<{ readonly person_key: string }>(
    store.db,
    `SELECT person_key FROM chat_people WHERE account_id = ? AND is_self = 1 LIMIT 1`,
    accountId,
  )?.person_key;
}

function isUsableName(name: string | undefined): name is string {
  const clean = name?.trim() ?? "";
  return clean.length > 0 && clean.toLowerCase() !== "unknown person";
}

function resolvePersonName(store: StoreDb, accountId: string, key: string): string {
  const known = sqlGet<{ readonly name: string }>(
    store.db,
    `SELECT name FROM chat_people WHERE account_id = ? AND person_key = ? LIMIT 1`,
    accountId,
    key,
  )?.name;
  if (isUsableName(known)) return known;
  const endpoint = sqlGet<{ readonly display_name: string }>(
    store.db,
    `SELECT display_name FROM identity_endpoints WHERE account_id = ? AND lower(value_norm) = ? LIMIT 1`,
    accountId,
    key,
  )?.display_name;
  if (isUsableName(endpoint)) return endpoint;
  const senders = sqlAll<{ readonly sender_subject_id: string; readonly sender_name: string }>(
    store.db,
    `SELECT sender_subject_id, sender_name FROM items WHERE account_id = ? AND sender_name != '' AND lower(sender_name) != 'unknown person' AND sender_subject_id != '' ORDER BY created_at DESC`,
    accountId,
  );
  const bySubject = senders.find((row) => toPersonKey(row.sender_subject_id) === key)?.sender_name;
  if (isUsableName(bySubject)) return bySubject;
  const sender = sqlGet<{ readonly sender_name: string }>(
    store.db,
    `SELECT sender_name FROM items WHERE account_id = ? AND sender_name != '' AND lower(sender_name) != 'unknown person' AND (lower(sender_email) = ? OR lower(sender_name) = ?) ORDER BY created_at DESC LIMIT 1`,
    accountId,
    key,
    key,
  )?.sender_name;
  return isUsableName(sender) ? sender : (findChatAppOf(accountId)?.describeUnnamed?.(key) ?? key);
}

export function describePeople(
  store: StoreDb,
  accountId: string,
  personKeys: ReadonlyArray<string>,
): string {
  return personKeys.map((key) => resolvePersonName(store, accountId, key)).join(", ");
}

function isKnownAccountPerson(store: StoreDb, accountId: string, key: string): boolean {
  const inPeople = sqlGet(
    store.db,
    `SELECT 1 FROM chat_people
     WHERE account_id = ? AND person_key = ? AND is_self = 0 AND is_bot = 0 LIMIT 1`,
    accountId,
    key,
  );
  if (inPeople !== undefined) return true;
  const inEndpoint = sqlGet(
    store.db,
    `SELECT 1 FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE e.account_id = ? AND lower(e.value_norm) = ? AND e.is_self = 0
       AND c.kind = 'dm' AND (e.value_norm != c.external_id OR c.external_id LIKE '%@unq.gbl.spaces')
     LIMIT 1`,
    accountId,
    key,
  );
  if (inEndpoint !== undefined) return true;
  const inMember = sqlGet(
    store.db,
    `SELECT 1 FROM chat_members m
     JOIN containers c ON c.id = m.container_id AND c.is_included = 1
     LEFT JOIN chat_people p ON p.account_id = c.account_id AND p.person_key = m.person_key
     WHERE c.account_id = ? AND m.person_key = ?
       AND IFNULL(p.is_self, 0) = 0 AND IFNULL(p.is_bot, 0) = 0
     LIMIT 1`,
    accountId,
    key,
  );
  if (inMember !== undefined) return true;
  const senders = sqlAll<{ readonly sender_subject_id: string }>(
    store.db,
    `SELECT DISTINCT sender_subject_id FROM items
     WHERE account_id = ? AND (flags_mask & 8) = 0 AND (flags_mask & ${String(FROM_APP_FLAG)}) = 0
       AND sender_subject_id != ''`,
    accountId,
  );
  return senders.some((row) => toPersonKey(row.sender_subject_id) === key);
}

export function validatePersonKeys(
  store: StoreDb,
  mode: "live" | "local-fixtures",
  account: EnabledChatAccount,
  personKeys: ReadonlyArray<string>,
): void {
  const selfKey = readSelfKey(store, account.id);
  const ownPart = account.id.toLowerCase().split(":").at(-1) ?? "";
  const accountSelf = account.source === "teams" ? `8:orgid:${ownPart}` : ownPart;
  const format = PERSON_KEY_BY_SOURCE[account.source];
  for (const key of personKeys) {
    if (key === selfKey || key === accountSelf) {
      throw new KnownFailure("Choose someone else to start a chat with.");
    }
    if (mode === "live" && !format.test(key)) {
      throw new KnownFailure("That person cannot be messaged in this workspace.");
    }
    if (!isKnownAccountPerson(store, account.id, key)) {
      throw new KnownFailure("That person is not in this workspace.");
    }
  }
}

export function findWorkspaceTeamHint(
  store: StoreDb,
  accountId: string,
  personKeys: ReadonlyArray<string>,
): string | undefined {
  for (const key of personKeys) {
    const row = sqlGet<{ readonly team_id: string | null }>(
      store.db,
      `SELECT json_extract(c.meta_json, '$.workspaceTeamId') AS team_id
       FROM chat_members m
       JOIN containers c ON c.id = m.container_id AND c.account_id = ?
       WHERE m.person_key = ? AND json_extract(c.meta_json, '$.workspaceTeamId') IS NOT NULL
       LIMIT 1`,
      accountId,
      key,
    );
    if (row?.team_id) return row.team_id;
  }
  return undefined;
}

function isSupersetOfMembers(members: ReadonlyArray<string>, wanted: ReadonlySet<string>): boolean {
  if (members.length <= wanted.size) return false;
  const memberSet = new Set(members);
  return [...wanted].every((key) => memberSet.has(key));
}

function pickInterleaved(
  first: ReadonlyArray<GroupDmRow>,
  second: ReadonlyArray<GroupDmRow>,
  limit: number,
): Array<GroupDmRow> {
  const picked: Array<GroupDmRow> = [];
  for (let i = 0; picked.length < limit && (i < first.length || i < second.length); i += 1) {
    const a = first[i];
    if (a !== undefined && picked.length < limit) picked.push(a);
    const b = second[i];
    if (b !== undefined && picked.length < limit) picked.push(b);
  }
  return picked;
}

export function selectGroupsToRefresh(args: {
  readonly store: StoreDb;
  readonly accountId: string;
  readonly wanted: ReadonlySet<string>;
  readonly selfKey: string | undefined;
  readonly maxExtra: number;
}): ReadonlyArray<GroupDmRow> {
  const { store, accountId, wanted, selfKey, maxExtra } = args;
  const matching: Array<GroupDmRow> = [];
  const supersets: Array<{ readonly group: GroupDmRow; readonly extra: number }> = [];
  const incomplete: Array<{ readonly group: GroupDmRow; readonly overlap: number }> = [];
  for (const group of listAccountGroupDms(store, accountId)) {
    const members = readGroupMemberKeys(store, accountId, group.id, selfKey);
    if (group.has_all !== 1) {
      const overlap = members.filter((key) => wanted.has(key)).length;
      incomplete.push({ group, overlap });
      continue;
    }
    if (matchesExactMembers(members, wanted)) matching.push(group);
    else if (isSupersetOfMembers(members, wanted)) {
      supersets.push({ group, extra: members.length - wanted.size });
    }
  }
  const rankedSupersets = supersets.toSorted((a, b) => a.extra - b.extra).map((item) => item.group);
  const rankedIncomplete = incomplete
    .toSorted((a, b) => b.overlap - a.overlap)
    .map((item) => item.group);
  return [...matching, ...pickInterleaved(rankedSupersets, rankedIncomplete, maxExtra)];
}
