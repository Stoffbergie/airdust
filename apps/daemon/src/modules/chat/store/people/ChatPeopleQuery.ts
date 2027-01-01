import type { DatabaseSync } from "node:sqlite";

import type { ChatPeopleView } from "@airdust/contracts";

import { sqlAll } from "../../../../store/queryRows.ts";
import { readRepeatedChats } from "../list/repeatedChats.ts";
import { DELETED_FLAG, SELF_FLAG } from "../list/shownInChannel.ts";

const MEMBERS_SQL = `SELECT m.container_id AS chat_id, p.name FROM chat_members m
  JOIN containers c ON c.id = m.container_id AND c.is_included = 1
  JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
  JOIN chat_people p ON p.account_id = c.account_id AND p.person_key = m.person_key
  WHERE p.is_self = 0 AND p.name <> ''`;

const WRITERS_SQL = `SELECT i.container_id AS chat_id, i.sender_name AS name FROM items i
  JOIN containers c ON c.id = i.container_id AND c.is_included = 1
  JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
  WHERE i.kind IN ('chat', 'chat_reply') AND (i.flags_mask & ${String(DELETED_FLAG | SELF_FLAG)}) = 0
    AND i.sender_name <> ''`;

/**
 * Reads who is in every chat, as far as it is known here: its members once they were read, and
 * whoever wrote in it. A chat that Slack lists twice has the people of both, as only one of them is
 * shown. Names stand once in a list, as most people are in several chats.
 */
export function queryChatPeople(db: DatabaseSync): ChatPeopleView {
  const rows = sqlAll<{ readonly chat_id: string; readonly name: string }>(
    db,
    `${MEMBERS_SQL} UNION ${WRITERS_SQL}`,
  );
  const places = new Map<string, number>();
  const chats: Record<string, Array<number>> = {};
  for (const { chat_id, name } of rows) {
    const place = places.get(name) ?? places.size;
    places.set(name, place);
    (chats[chat_id] ??= []).push(place);
  }
  for (const [chatId, copies] of readRepeatedChats(db)) {
    for (const copy of copies) (chats[copy] ??= []).push(...(chats[chatId] ?? []));
  }
  return { names: [...places.keys()], chats };
}
