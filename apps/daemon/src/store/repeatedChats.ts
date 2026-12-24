import type { DatabaseSync } from "node:sqlite";

import { UNSENT_SQL } from "./chatDelivery.ts";
import { sqlAll } from "./queryRows.ts";

const CANNOT_BE_READ_SQL = `'reconnect_required', 'permission_required', 'degraded'`;

/** Higher for an account that can be read, then for a whole organisation. */
function buildRankSql(account: string): string {
  return `(IIF(${account}.freshness IN (${CANNOT_BE_READ_SQL}), 0, 2) +
    (${account}.meta_json ->> '$.teamId' = ${account}.meta_json ->> '$.enterpriseId'))`;
}

const REPEATED_PAIRS_SQL = `FROM accounts here
  JOIN accounts other ON other.source = 'slack' AND other.enabled = 1
    AND other.meta_json ->> '$.enterpriseId' = here.meta_json ->> '$.enterpriseId'
    AND other.meta_json ->> '$.userId' = here.meta_json ->> '$.userId'
  JOIN containers c ON c.account_id = here.id
  JOIN containers twin ON twin.id = other.id || ':' || c.external_id
    AND (twin.is_included, ${buildRankSql("other")}, here.id)
      > (c.is_included, ${buildRankSql("here")}, other.id)
  WHERE here.source = 'slack'
    AND NOT EXISTS (${UNSENT_SQL} AND unsent.container_id = c.id)`;

/**
 * SQL listing the chats that lists leave out because they show under another account. Slack lists
 * the chats of an organisation there and again in each workspace the person signed in to, and says
 * only in the organisation how far they were read. A chat with an unsent message always shows.
 */
export const REPEATED_CHATS_SQL = `SELECT c.id ${REPEATED_PAIRS_SQL}`;

/** The copies that go before each repeated chat. */
export type RepeatedChats = ReadonlyMap<string, ReadonlyArray<string>>;

/** Reads the repeated chats, each with every copy that goes before it. */
export function readRepeatedChats(db: DatabaseSync): RepeatedChats {
  const pairs = sqlAll<{ readonly id: string; readonly twinId: string }>(
    db,
    `SELECT c.id, twin.id AS twinId ${REPEATED_PAIRS_SQL}`,
  );
  const repeatedChats = new Map<string, Array<string>>();
  for (const { id, twinId } of pairs) {
    repeatedChats.set(id, [...(repeatedChats.get(id) ?? []), twinId]);
  }
  return repeatedChats;
}

/**
 * Leaves out what was found in a repeated chat and in a copy that goes before it. What only the
 * repeated chat has stays. The id of everything in a chat contains the id of the chat.
 */
export function leaveOutFoundTwice<Found extends { readonly id: string }>(
  found: ReadonlyArray<Found>,
  repeatedChats: RepeatedChats,
  readChatId: (one: Found) => string | null | undefined,
): Array<Found> {
  const ids = new Set(found.map(({ id }) => id));
  return found.filter((one) => {
    const chatId = readChatId(one) ?? "";
    const twinIds = repeatedChats.get(chatId) ?? [];
    return !twinIds.some((twinId) => ids.has(one.id.replace(chatId, twinId)));
  });
}
