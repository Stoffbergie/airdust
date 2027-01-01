import type { DatabaseSync } from "node:sqlite";

import type { ChatMembersView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { readPictureUrls, SELF_PERSON } from "../../../people/store/personPictures.ts";
import { readShownPresence } from "../../../presence/store/peoplePresence.ts";
import type { ChatContainerMeta } from "../../list/chatContainerMeta.ts";
import type { ChatClock } from "../messages/chatTimeLabels.ts";
import { listChatMemberKeys } from "./storedChatPeople.ts";

interface MemberRow {
  readonly person_key: string;
  readonly name: string;
  readonly is_self: number;
  readonly avatar_url: string | null;
  readonly presence: string | null;
}

/** Finds the one-to-one chat with each person of an account. */
export function readDirectMessageIds(
  db: DatabaseSync,
  accountId: string,
): ReadonlyMap<string, string> {
  const rows = sqlAll<{ readonly person: string; readonly dm_id: string }>(
    db,
    `SELECT lower(e.value_norm) AS person, e.dm_id FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE e.account_id = ?`,
    accountId,
  );
  return new Map(rows.map((row) => [row.person, row.dm_id]));
}

function toMemberView(
  db: DatabaseSync,
  accountId: string,
  row: MemberRow,
  known: {
    readonly directMessages: ReadonlyMap<string, string>;
    readonly findPicture: ReturnType<typeof readPictureUrls>;
    readonly clock: ChatClock;
  },
): ChatMembersView["members"][number] {
  const { directMessages, findPicture, clock } = known;
  const isSelf = row.is_self === 1;
  const dmId = directMessages.get(row.person_key);
  const seen = isSelf ? undefined : readShownPresence(db, accountId, row.person_key, clock);
  const presence =
    seen?.presence ??
    ((row.presence ?? "unknown") as ChatMembersView["members"][number]["presence"]);
  return {
    id: row.person_key,
    name: row.name,
    ...buildSenderVisual(row.name),
    avatarUrl:
      findPicture(accountId, isSelf ? SELF_PERSON : row.person_key) ?? row.avatar_url ?? undefined,
    isSelf,
    presence: isSelf ? ("unknown" as const) : presence,
    awaySince: seen?.awaySince,
    until: seen?.until,
    outOfOffice: seen?.outOfOffice,
    dmId: isSelf ? undefined : dmId,
  };
}

/** Reads those of these people whose names are known, sorted by name. Leaves out bots. */
export function queryKnownPeople(
  db: DatabaseSync,
  accountId: string,
  personKeys: ReadonlyArray<string>,
  clock: ChatClock,
): ChatMembersView["members"] {
  const rows = sqlAll<MemberRow>(
    db,
    `SELECT p.person_key, p.name, p.is_self,
            (SELECT e.avatar_url FROM identity_endpoints e
             WHERE e.account_id = ?1 AND lower(e.value_norm) = p.person_key AND e.avatar_url IS NOT NULL
             LIMIT 1) AS avatar_url,
            (SELECT e.presence FROM identity_endpoints e
             WHERE e.account_id = ?1 AND lower(e.value_norm) = p.person_key AND e.presence != 'unknown'
             LIMIT 1) AS presence
     FROM chat_people p
     WHERE p.account_id = ?1 AND p.is_bot = 0
       AND p.person_key IN (SELECT value FROM json_each(?2))`,
    accountId,
    JSON.stringify(personKeys),
  );
  const directMessages = readDirectMessageIds(db, accountId);
  const findPicture = readPictureUrls(db);
  return rows
    .map((row) => toMemberView(db, accountId, row, { directMessages, findPicture, clock }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Lists who is in a conversation by name, and how many there are. Bots do not count. */
export function queryChatMembers(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): ChatMembersView | undefined {
  const channel = sqlGet<{
    readonly account_id: string;
    readonly member_count: number;
    readonly meta_json: string;
  }>(db, `SELECT account_id, member_count, meta_json FROM containers WHERE id = ?`, channelId);
  if (channel === undefined) return undefined;
  const accountId = channel.account_id;
  const meta = parseJsonSafe<ChatContainerMeta>(channel.meta_json, {});
  const counted = sqlGet<{ readonly known: number; readonly bots: number }>(
    db,
    `SELECT count(*) AS known, IFNULL(SUM(p.is_bot), 0) AS bots FROM chat_members m
     LEFT JOIN chat_people p ON p.account_id = ? AND p.person_key = m.person_key
     WHERE m.container_id = ?`,
    accountId,
    channelId,
  );
  const members = queryKnownPeople(db, accountId, listChatMemberKeys(db, channelId), clock);
  const { known = 0, bots = 0 } = counted ?? {};
  const atLeast = meta.hasAllMembers === true ? 0 : channel.member_count;
  return {
    isRead: meta.membersReadAtMs !== undefined,
    total: Math.max(0, known - bots, atLeast - bots),
    members,
  };
}
