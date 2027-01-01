// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type {
  AvatarTint,
  ChatPersonToMention,
  NewChatDirectoryView,
  PeopleToMentionView,
} from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { getMailReader } from "../../../appModules.ts";
import { readPictureUrls, toPersonKey } from "../../../people/store/personPictures.ts";
import { readPresenceObservation } from "../../../presence/store/peoplePresence.ts";
import type { ChatContainerMeta } from "../../list/chatContainerMeta.ts";
import { CHAT_SOURCES_SQL } from "../chatSourcesSql.ts";
import { isBotPersonKey } from "../messages/chatAuthorId.ts";
import { listEveryoneToMention } from "../people/everyoneToMention.ts";
import { listGroupsToMention } from "../people/knownMentionGroups.ts";
import {
  type AccountPerson,
  CAN_START_CHATS_SQL,
  CHAT_LAST_MS_SQL,
  mergePeopleAcrossAccounts,
  type NewChatPresence,
  pickNewerPresence,
  readNewChatChannels,
  resolveTeamsDmPersonKey,
  type TimedPresence,
} from "../people/newChatPeople.ts";
import { listChatMemberKeys } from "../people/storedChatPeople.ts";
import { type ChatAccountRow, mergeSenderPeople, normalizeEmail } from "./newChatSenders.ts";
import { REPEATED_CHATS_SQL } from "./repeatedChats.ts";
import { isUnnamedChat } from "./unnamedChat.ts";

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
     WHERE source IN (${CHAT_SOURCES_SQL}) AND enabled = 1
       AND ${CAN_START_CHATS_SQL}
     ORDER BY CASE source WHEN 'teams' THEN 0 ELSE 1 END, id ASC`,
  );
}

export function isUnknownPersonName(name: string): boolean {
  return name.trim().toLowerCase() === "unknown person";
}

function readAccountKeySets(
  db: DatabaseSync,
  account: ChatAccountRow,
): { readonly selfKeys: ReadonlySet<string>; readonly excludedKeys: ReadonlySet<string> } {
  const ownPart = account.id.toLowerCase().split(":").at(-1) ?? "";
  const accountSelf = account.source === "teams" ? `8:orgid:${ownPart}` : ownPart;
  const rows = sqlAll<{ readonly person_key: string; readonly is_self: number }>(
    db,
    `SELECT person_key, is_self FROM chat_people
     WHERE account_id = ? AND (is_self = 1 OR (is_bot = 1 AND lower(person_key) != 'uslackbot'))`,
    account.id,
  );
  const selfKeys = new Set([
    accountSelf,
    ...rows.filter((row) => row.is_self === 1).map((row) => toPersonKey(row.person_key)),
  ]);
  const excludedKeys = new Set([accountSelf, ...rows.map((row) => toPersonKey(row.person_key))]);
  return { selfKeys, excludedKeys };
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
     WHERE account_id = ? AND is_self = 0 AND is_bot = 0
       AND name != '' AND lower(name) != 'unknown person'`,
    account.id,
  );
  for (const row of rows) {
    const key = toPersonKey(row.person_key);
    const visual = buildSenderVisual(row.name);
    const seen = readPresenceObservation(account.id, key);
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
      presence: seen?.presence ?? "unknown",
      presenceAtMs: seen?.atMs ?? 0,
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

function resolveDmPresence(
  accountId: string,
  personId: string | undefined,
  row: DirectMessagePersonRow,
  existing: AccountPerson | undefined,
): TimedPresence {
  const seen = readPresenceObservation(accountId, personId);
  const next: TimedPresence =
    seen !== undefined
      ? { presence: seen.presence, presenceAtMs: seen.atMs }
      : { presence: (row.presence ?? "unknown") as NewChatPresence, presenceAtMs: 0 };
  return existing === undefined ? next : pickNewerPresence(existing, next);
}

function buildDirectMessagePerson(args: {
  readonly account: ChatAccountRow;
  readonly row: DirectMessagePersonRow;
  readonly personId: string | undefined;
  readonly existing: AccountPerson | undefined;
  readonly avatarUrl: string | undefined;
}): AccountPerson {
  const { account, row, personId, existing, avatarUrl } = args;
  const resolvedPresence = resolveDmPresence(account.id, personId, row, existing);
  const dmVisual = buildDmVisual(row, avatarUrl);
  const fallbackEmail = normalizeEmail(personId);
  return {
    accountId: account.id,
    source: account.source,
    workspaceName: account.label || account.display_name,
    personId,
    name: existing?.name || row.name,
    email: existing?.email ?? fallbackEmail,
    initials: existing?.initials ?? dmVisual.initials,
    tint: existing?.tint ?? dmVisual.tint,
    avatarUrl: existing?.avatarUrl ?? dmVisual.avatarUrl,
    presence: resolvedPresence.presence,
    presenceAtMs: resolvedPresence.presenceAtMs,
    dmId: existing?.dmId ?? row.dm_id,
    lastMs: Math.max(existing?.lastMs ?? 0, row.last_ms ?? 0),
    dmLastMs: existing?.dmLastMs ?? row.last_ms ?? 0,
  };
}

interface AccountReadContext {
  readonly db: DatabaseSync;
  readonly account: ChatAccountRow;
  readonly selfKeys: ReadonlySet<string>;
  readonly excludedKeys: ReadonlySet<string>;
  readonly findPicture: (accountId: string, personId: string) => string | undefined;
  /** Whether chats that show under another account of the same organisation count here too. */
  readonly hasRepeatedChats: boolean;
  /** The chat that this is read for. */
  readonly openChatId?: string | undefined;
}

/**
 * Adds the chats with one person. For somebody who has several, the one that is open counts, or
 * else the newest.
 */
function mergeDirectMessagePeople(
  ctx: AccountReadContext,
  byKey: Map<string, AccountPerson>,
): void {
  const { db, account, selfKeys, excludedKeys, findPicture, hasRepeatedChats } = ctx;
  const rows = sqlAll<DirectMessagePersonRow>(
    db,
    `SELECT c.id AS dm_id, lower(e.value_norm) AS person_key,
            COALESCE(NULLIF(e.display_name, ''), c.name) AS name,
            e.initials, e.tint, e.avatar_url, e.presence,
            ${CHAT_LAST_MS_SQL} AS last_ms
     FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE e.account_id = ? AND e.is_self = 0 AND c.kind = 'dm'
       AND c.external_id NOT LIKE '48:%' AND lower(e.value_norm) NOT LIKE '48:%'
       ${hasRepeatedChats ? "" : `AND c.id NOT IN (${REPEATED_CHATS_SQL})`}
       AND (e.value_norm != c.external_id OR c.external_id LIKE '%@unq.gbl.spaces')
     ORDER BY c.id IS ? DESC, last_ms DESC`,
    account.id,
    ctx.openChatId ?? null,
  );
  for (const row of rows) {
    if (row.name.length === 0 || isUnnamedChat(row.name) || isUnknownPersonName(row.name)) continue;
    const rawKey = toPersonKey(row.person_key);
    if (selfKeys.has(rawKey)) continue;
    const isLegacyTeamsDm = account.source === "teams" && rawKey.startsWith("19:");
    const personId = isLegacyTeamsDm
      ? resolveTeamsDmPersonKey({ db, dmId: row.dm_id, excludedKeys })
      : rawKey;
    const mapKey = personId ?? `dm:${row.dm_id}`;
    const avatarUrl = personId === undefined ? undefined : findPicture(account.id, personId);
    byKey.set(
      mapKey,
      buildDirectMessagePerson({
        account,
        row,
        personId,
        existing: byKey.get(mapKey),
        avatarUrl,
      }),
    );
  }
}

/** Lists everyone known in one account, except the person themself, and bots with their own chat. */
function readAccountPeople(
  options: Omit<AccountReadContext, "selfKeys" | "excludedKeys">,
): ReadonlyArray<AccountPerson> {
  const { db, account, findPicture } = options;
  const { selfKeys, excludedKeys } = readAccountKeySets(db, account);
  const byKey = new Map<string, AccountPerson>();
  addKnownAccountPeople(db, account, findPicture, byKey);
  mergeDirectMessagePeople({ ...options, selfKeys, excludedKeys }, byKey);
  mergeSenderPeople(db, account, excludedKeys, byKey);
  return [...byKey.values()];
}

/** Lists whom a message in a chat can name, those written with last first. */
export function queryPeopleToMention(
  db: DatabaseSync,
  channelId: string,
  { isInThread }: { readonly isInThread: boolean },
): PeopleToMentionView {
  const chat = sqlGet<{
    readonly account_id: string;
    readonly source: string;
    readonly name: string;
    readonly kind: string;
    readonly meta_json: string;
  }>(
    db,
    `SELECT account_id, source, name, kind, meta_json FROM containers WHERE id = ?`,
    channelId,
  );
  const account = readEnabledChatAccounts(db).find(({ id }) => id === chat?.account_id);
  if (chat === undefined || account === undefined) {
    return { isRead: true, isComplete: true, here: [], groups: [], everyone: [], others: [] };
  }
  const { excludedKeys } = readAccountKeySets(db, account);
  const memberKeys = new Set(listChatMemberKeys(db, channelId));
  const here: Array<ChatPersonToMention> = [];
  const others: Array<ChatPersonToMention> = [];
  const known = readAccountPeople({
    db,
    account,
    findPicture: readPictureUrls(db),
    hasRepeatedChats: true,
    openChatId: channelId,
  });
  const people = known.toSorted((a, b) => b.lastMs - a.lastMs || a.name.localeCompare(b.name));
  for (const { personId: id, dmId, name, email, initials, tint, avatarUrl } of people) {
    if (id === undefined || excludedKeys.has(id) || isBotPersonKey(id)) continue;
    const isHere = memberKeys.has(id) || dmId === channelId;
    (isHere ? here : others).push({ id, name, email, initials, tint, avatarUrl });
  }
  const meta = parseJsonSafe<ChatContainerMeta>(chat.meta_json, {});
  const isChannel = chat.kind === "channel";
  const groups = isChannel ? listGroupsToMention(account.id, meta.workspaceTeamId) : [];
  const isWithOnePerson = people.some(
    ({ personId, dmId }) => personId !== undefined && dmId === channelId,
  );
  return {
    isRead: meta.membersReadAtMs !== undefined,
    isComplete: meta.hasAllMembers === true || isWithOnePerson,
    here,
    groups,
    everyone: listEveryoneToMention(db, { ...chat, id: channelId, isInThread }),
    others,
  };
}

/**
 * Lists everyone and every channel or group chat that a new message can go to. Lets the daemon
 * answer other requests after each account.
 */
export async function queryNewChatDirectory(db: DatabaseSync): Promise<NewChatDirectoryView> {
  const findPicture = readPictureUrls(db);
  const entries: Array<AccountPerson> = [];
  for (const account of readEnabledChatAccounts(db)) {
    entries.push(...readAccountPeople({ db, account, findPicture, hasRepeatedChats: false }));
    await NodeTimersPromises.setImmediate();
  }
  return {
    people: mergePeopleAcrossAccounts(entries),
    channels: readNewChatChannels(db),
    mailed: getMailReader().threads.listPeopleWrittenTo(db),
  };
}
