import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  ChatSourceId,
  DirectMessageView,
  NewChatChannelOption,
  NewChatPersonOption,
  NewChatTargetOption,
} from "@airdust/contracts";

import { sqlAll } from "../../../../store/queryRows.ts";
import { toPersonKey } from "../../../people/store/personPictures.ts";
import { CHAT_SOURCES_SQL } from "../chatSourcesSql.ts";
import { REPEATED_CHATS_SQL } from "../list/repeatedChats.ts";
import { FROM_APP_FLAG } from "../messages/chatAuthorId.ts";

/**
 * Leaves out a WhatsApp account that this Mac is no longer signed in to. Another one took its
 * place, so nothing can be sent there again.
 */
export const CAN_START_CHATS_SQL = `(accounts.source <> 'whatsapp'
  OR accounts.freshness <> 'reconnect_required')`;

/**
 * When the last message of the chat `c` was written, or 0 when nothing says so. It may not be
 * downloaded yet. One of mine that is not known to have been sent does not count.
 */
export const CHAT_LAST_MS_SQL = `MAX(
  COALESCE((SELECT MAX(i.created_at) FROM items i
            WHERE i.container_id = c.id AND i.id NOT LIKE 'msg-local-%'), 0),
  COALESCE(json_extract(c.meta_json, '$.latestMs'), 0)
)`;

export type NewChatPresence = DirectMessageView["presence"];

export interface TimedPresence {
  readonly presence: NewChatPresence;
  readonly presenceAtMs: number;
}

export interface AccountPerson extends TimedPresence {
  readonly accountId: string;
  readonly source: ChatSourceId;
  readonly workspaceName: string;
  readonly personId?: string | undefined;
  readonly name: string;
  readonly email?: string | undefined;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl?: string | undefined;
  readonly dmId?: string | undefined;
  /** The last sign of them in any chat. */
  readonly lastMs: number;
  /** The last message in the chat with only them. */
  readonly dmLastMs?: number | undefined;
}

/** Returns whichever presence observation is newer by timestamp, falling back to non-unknown. */
export function pickNewerPresence(a: TimedPresence, b: TimedPresence): TimedPresence {
  if (a.presenceAtMs !== b.presenceAtMs) return b.presenceAtMs > a.presenceAtMs ? b : a;
  if (a.presence === "unknown" && b.presence !== "unknown") return b;
  return a;
}

function toTarget(person: AccountPerson): NewChatTargetOption {
  return {
    accountId: person.accountId,
    source: person.source,
    workspaceName: person.workspaceName,
    ...(person.personId !== undefined ? { personId: person.personId } : {}),
    ...(person.dmId !== undefined ? { dmId: person.dmId } : {}),
    lastAtMs: person.dmLastMs ?? 0,
  };
}

interface MergedPersonGroup {
  id: string;
  name: string;
  email?: string | undefined;
  initials: string;
  tint: AvatarTint;
  avatarUrl?: string | undefined;
  presence: NewChatPresence;
  presenceAtMs: number;
  lastMs: number;
  targets: Array<NewChatTargetOption>;
  accounts: Set<string>;
}

function appendToPersonGroup(group: MergedPersonGroup, person: AccountPerson): void {
  group.email ??= person.email;
  group.avatarUrl ??= person.avatarUrl;
  const newest = pickNewerPresence(group, person);
  group.presence = newest.presence;
  group.presenceAtMs = newest.presenceAtMs;
  group.lastMs = Math.max(group.lastMs, person.lastMs);
  group.targets.push(toTarget(person));
  group.accounts.add(person.accountId);
}

function createPersonGroup(person: AccountPerson): MergedPersonGroup {
  return {
    id: `${person.accountId}:${person.personId ?? person.dmId ?? person.name}`,
    name: person.name,
    email: person.email,
    initials: person.initials,
    tint: person.tint,
    avatarUrl: person.avatarUrl,
    presence: person.presence,
    presenceAtMs: person.presenceAtMs,
    lastMs: person.lastMs,
    targets: [toTarget(person)],
    accounts: new Set([person.accountId]),
  };
}

/**
 * Whether someone may be the person of a group with the same name. WhatsApp only knows a number, so
 * nobody there is taken for a colleague.
 */
function canMergeByName(group: MergedPersonGroup, person: AccountPerson): boolean {
  if ([person, ...group.targets].some(({ source }) => source === "whatsapp")) return false;
  if (group.accounts.has(person.accountId)) return false;
  if (group.email !== undefined && person.email !== undefined) return false;
  return person.name.trim().includes(" ");
}

function fileUnder(
  groupsByKey: Map<string, Array<MergedPersonGroup>>,
  key: string,
  group: MergedPersonGroup,
): void {
  const filed = groupsByKey.get(key);
  if (filed === undefined) groupsByKey.set(key, [group]);
  else filed.push(group);
}

/**
 * Finds names that several people in one account have. WhatsApp does not count, as nobody merges
 * there.
 */
function findAmbiguousNames(entries: ReadonlyArray<AccountPerson>): ReadonlySet<string> {
  const mergeable = entries.filter(({ source }) => source !== "whatsapp");
  const byAccountAndName = Map.groupBy(
    mergeable,
    ({ accountId, name }) => `${accountId}\0${name.toLowerCase()}`,
  );
  const shared = [...byAccountAndName.values()].filter((people) => people.length > 1);
  return new Set(shared.flatMap(([person]) => person?.name.toLowerCase() ?? []));
}

/** Merges the same person across separate chat accounts and sorts recent conversations first. */
export function mergePeopleAcrossAccounts(
  entries: ReadonlyArray<AccountPerson>,
): Array<NewChatPersonOption> {
  const groups: Array<MergedPersonGroup> = [];
  const withEmail = entries.filter((person) => person.email !== undefined);
  const withoutEmail = entries.filter((person) => person.email === undefined);
  const ambiguousNames = findAmbiguousNames(entries);
  const groupsByEmail = new Map<string, Array<MergedPersonGroup>>();
  const groupsByName = new Map<string, Array<MergedPersonGroup>>();
  const addGroup = (person: AccountPerson): void => {
    const group = createPersonGroup(person);
    groups.push(group);
    fileUnder(groupsByName, person.name.toLowerCase(), group);
    if (person.email !== undefined) fileUnder(groupsByEmail, person.email, group);
  };
  for (const person of withEmail) {
    const match = groupsByEmail
      .get(person.email ?? "")
      ?.find((group) => !group.accounts.has(person.accountId));
    if (match === undefined) addGroup(person);
    else appendToPersonGroup(match, person);
  }
  for (const person of withoutEmail) {
    const name = person.name.toLowerCase();
    const named = ambiguousNames.has(name) ? [] : (groupsByName.get(name) ?? []);
    const matches = named.filter((group) => canMergeByName(group, person));
    if (matches.length === 1 && matches[0] !== undefined) appendToPersonGroup(matches[0], person);
    else addGroup(person);
  }
  return groups
    .toSorted((a, b) => b.lastMs - a.lastMs || a.name.localeCompare(b.name))
    .map(
      ({ accounts: _accounts, lastMs: _lastMs, presenceAtMs: _presenceAtMs, ...option }) => option,
    );
}

function deriveAccountSelfKey(accountId: string, source: ChatSourceId): string {
  const ownPart = accountId.toLowerCase().split(":").at(-1) ?? "";
  if (ownPart.length === 0) return "";
  return source === "teams" ? `8:orgid:${ownPart}` : ownPart;
}

function readCompleteChannelRosters(db: DatabaseSync): ReadonlyMap<string, Array<string>> {
  const memberRows = sqlAll<{
    readonly container_id: string;
    readonly account_id: string;
    readonly source: ChatSourceId;
    readonly person_key: string;
  }>(
    db,
    `SELECT m.container_id, c.account_id, c.source, m.person_key FROM chat_members m
     JOIN containers c ON c.id = m.container_id AND c.is_included = 1
       AND json_extract(c.meta_json, '$.hasAllMembers') = 1
     LEFT JOIN chat_people p ON p.account_id = c.account_id AND p.person_key = m.person_key
     WHERE IFNULL(p.is_self, 0) = 0 AND IFNULL(p.is_bot, 0) = 0`,
  );
  const membersByContainer = new Map<string, Array<string>>();
  for (const row of memberRows) {
    if (row.person_key === deriveAccountSelfKey(row.account_id, row.source)) continue;
    const list = membersByContainer.get(row.container_id);
    if (list === undefined) membersByContainer.set(row.container_id, [row.person_key]);
    else list.push(row.person_key);
  }
  return membersByContainer;
}

/** Resolves a real `8:` Teams person key for an older DM stored under a `19:…@unq.gbl.spaces` id. */
export function resolveTeamsDmPersonKey(args: {
  readonly db: DatabaseSync;
  readonly dmId: string;
  readonly excludedKeys: ReadonlySet<string>;
}): string | undefined {
  const { db, dmId, excludedKeys } = args;
  const members = sqlAll<{ readonly person_key: string }>(
    db,
    `SELECT person_key FROM chat_members WHERE container_id = ? AND person_key LIKE '8:%'`,
    dmId,
  );
  const fromMember = members.find((row) => !excludedKeys.has(row.person_key))?.person_key;
  if (fromMember !== undefined) return fromMember;
  const senders = sqlAll<{ readonly sender_subject_id: string }>(
    db,
    `SELECT sender_subject_id FROM items
     WHERE container_id = ? AND (flags_mask & 8) = 0
       AND (flags_mask & ${String(FROM_APP_FLAG)}) = 0 AND sender_subject_id != ''
     ORDER BY created_at DESC`,
    dmId,
  );
  for (const row of senders) {
    const key = toPersonKey(row.sender_subject_id);
    if (key.startsWith("8:") && !excludedKeys.has(key)) return key;
  }
  return undefined;
}

interface NewChatChannelRow {
  readonly id: string;
  readonly account_id: string;
  readonly source: ChatSourceId;
  readonly workspace_name: string;
  readonly name: string;
  readonly member_count: number;
  readonly is_group: number;
  readonly has_all: number;
  readonly total_members: number;
  readonly is_self_dm: number;
  readonly last_ms: number;
}

/** Lists all included channels and group DMs for the New chat directory. */
export function readNewChatChannels(db: DatabaseSync): Array<NewChatChannelOption> {
  const rows = sqlAll<NewChatChannelRow>(
    db,
    `SELECT c.id, c.account_id, c.source, c.workspace_name, c.name, c.member_count,
            CASE WHEN c.kind = 'dm' AND e.value_norm = c.external_id
              AND c.external_id NOT LIKE '%@unq.gbl.spaces' THEN 1 ELSE 0 END AS is_group,
            CASE WHEN json_extract(c.meta_json, '$.hasAllMembers') = 1 THEN 1 ELSE 0 END AS has_all,
            (SELECT COUNT(*) FROM chat_members m
             LEFT JOIN chat_people p
               ON p.account_id = c.account_id AND p.person_key = m.person_key
             WHERE m.container_id = c.id AND IFNULL(p.is_bot, 0) = 0) AS total_members,
            CASE WHEN c.external_id = '48:notes'
              OR (c.source IN ('slack', 'whatsapp') AND c.kind = 'dm' AND e.value_norm IS NOT NULL
                  AND (self_p.person_key IS NOT NULL
                       OR lower(c.account_id) LIKE '%:' || lower(e.value_norm)))
              THEN 1 ELSE 0 END AS is_self_dm,
            ${CHAT_LAST_MS_SQL} AS last_ms
     FROM containers c
     JOIN accounts ON accounts.id = c.account_id AND accounts.enabled = 1
       AND ${CAN_START_CHATS_SQL}
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     LEFT JOIN chat_people self_p
       ON self_p.account_id = c.account_id AND self_p.is_self = 1
       AND lower(e.value_norm) = self_p.person_key
     WHERE c.is_included = 1 AND c.source IN (${CHAT_SOURCES_SQL})
       AND c.id NOT IN (${REPEATED_CHATS_SQL})
       AND (c.kind = 'channel' OR c.external_id = '48:notes'
            OR (c.source IN ('slack', 'whatsapp') AND c.kind = 'dm' AND e.value_norm IS NOT NULL
                AND (self_p.person_key IS NOT NULL
                     OR lower(c.account_id) LIKE '%:' || lower(e.value_norm)))
            OR (c.kind = 'dm' AND e.value_norm = c.external_id
                AND c.external_id NOT LIKE '%@unq.gbl.spaces'))
     ORDER BY CASE c.source WHEN 'teams' THEN 0 ELSE 1 END, c.name ASC`,
  );
  const membersByContainer = readCompleteChannelRosters(db);
  return rows.map((row) => {
    const roster = membersByContainer.get(row.id) ?? [];
    let memberCount = row.member_count;
    if (row.is_self_dm === 1) memberCount = 1;
    else if (row.has_all === 1) memberCount = row.total_members;
    return {
      id: row.id,
      accountId: row.account_id,
      source: row.source,
      workspaceName: row.workspace_name,
      name: row.name,
      isGroup: row.is_group === 1,
      memberCount,
      memberPersonIds: roster,
      lastAtMs: row.last_ms,
    };
  });
}
