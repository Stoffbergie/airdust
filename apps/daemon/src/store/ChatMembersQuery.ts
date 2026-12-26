import type { DatabaseSync } from "node:sqlite";

import type { ChatMembersView } from "@airdust/contracts";

import type { ChatContainerMeta } from "../adapters/chatContainerMeta.ts";
import { buildSenderVisual } from "../adapters/teams/teamsParser.ts";
import { readLatestPresence } from "./peoplePresence.ts";
import { readPictureUrls, SELF_PERSON } from "./personPictures.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

interface MemberRow {
  readonly person_key: string;
  readonly name: string;
  readonly is_self: number;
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

/** Lists who is in a conversation by name, and how many there are. Bots do not count. */
export function queryChatMembers(db: DatabaseSync, channelId: string): ChatMembersView | undefined {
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
  const rows = sqlAll<MemberRow>(
    db,
    `SELECT m.person_key, p.name, p.is_self FROM chat_members m
     JOIN chat_people p ON p.account_id = ? AND p.person_key = m.person_key
     WHERE m.container_id = ? AND p.is_bot = 0`,
    accountId,
    channelId,
  );
  const directMessages = readDirectMessageIds(db, accountId);
  const findPicture = readPictureUrls(db);
  const members = rows
    .map((row) => {
      const isSelf = row.is_self === 1;
      const dmId = directMessages.get(row.person_key);
      const presence = readLatestPresence({ accountId, personId: row.person_key }, dmId);
      return {
        id: row.person_key,
        name: row.name,
        ...buildSenderVisual(row.name),
        avatarUrl: findPicture(accountId, isSelf ? SELF_PERSON : row.person_key),
        isSelf,
        presence: isSelf || presence === undefined ? ("unknown" as const) : presence,
        dmId: isSelf ? undefined : dmId,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const { known = 0, bots = 0 } = counted ?? {};
  const atLeast = meta.hasAllMembers === true ? 0 : channel.member_count;
  return {
    isRead: meta.membersReadAtMs !== undefined,
    total: Math.max(0, known - bots, atLeast - bots),
    members,
  };
}
