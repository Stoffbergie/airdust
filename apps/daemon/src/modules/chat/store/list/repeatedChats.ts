import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../../store/queryRows.ts";
import { WITH_UNSENT_SQL } from "../messages/chatDelivery.ts";

const CANNOT_BE_READ_SQL = `'reconnect_required', 'permission_required', 'degraded'`;

/** Higher for an account that can be read, then for a whole organisation. */
function buildRankSql(account: string): string {
  return `(IIF(${account}.freshness IN (${CANNOT_BE_READ_SQL}), 0, 2) +
    (${account}.meta_json ->> '$.teamId' = ${account}.meta_json ->> '$.enterpriseId'))`;
}

/** `CROSS JOIN` has SQLite start from the few accounts instead of from every chat. */
const REPEATED_PAIRS_SQL = `FROM accounts here
  CROSS JOIN accounts other ON other.id <> here.id AND other.source = 'slack' AND other.enabled = 1
    AND other.meta_json ->> '$.enterpriseId' = here.meta_json ->> '$.enterpriseId'
    AND other.meta_json ->> '$.userId' = here.meta_json ->> '$.userId'
  CROSS JOIN containers c ON c.account_id = here.id
  CROSS JOIN containers twin ON twin.id = other.id || ':' || c.external_id
    AND (twin.is_included, ${buildRankSql("other")}, here.id)
      > (c.is_included, ${buildRankSql("here")}, other.id)
  WHERE here.source = 'slack'`;

/**
 * SQL listing the chats that lists leave out because they show under another account. Slack lists
 * the chats of an organisation there and again in each workspace the person signed in to, and says
 * only in the organisation how far they were read. A chat with an unsent message always shows.
 */
export const REPEATED_CHATS_SQL = `SELECT c.id ${REPEATED_PAIRS_SQL}
  AND NOT EXISTS (${WITH_UNSENT_SQL} SELECT 1 FROM unsent WHERE unsent.container_id = c.id)`;

/** The copies that go before each chat that has any, the first one first. */
export type RepeatedChats = ReadonlyMap<string, ReadonlyArray<string>>;

/** Reads the chats that have a copy that goes before them, also those with an unsent message. */
export function readRepeatedChats(db: DatabaseSync): RepeatedChats {
  const pairs = sqlAll<{ readonly id: string; readonly twinId: string }>(
    db,
    `SELECT c.id, twin.id AS twinId ${REPEATED_PAIRS_SQL}
     ORDER BY twin.is_included DESC, ${buildRankSql("other")} DESC, other.id`,
  );
  const repeatedChats = new Map<string, Array<string>>();
  for (const { id, twinId } of pairs) {
    repeatedChats.set(id, [...(repeatedChats.get(id) ?? []), twinId]);
  }
  return repeatedChats;
}

/** Lists a chat with every copy of it under another account. */
export function listChatCopies(db: DatabaseSync, chatId: string): ReadonlyArray<string> {
  const repeatedChats = readRepeatedChats(db);
  const behind = [...repeatedChats].filter(([, twinIds]) => twinIds.includes(chatId));
  return [chatId, ...(repeatedChats.get(chatId) ?? []), ...behind.map(([id]) => id)];
}

/**
 * Shows what was found in several copies of a chat once: the first copy, in the place of the best
 * match. What only one copy has stays. The id of what Slack has in a chat contains the chat's id.
 */
export function mergeFoundCopies<Found extends { readonly id: string }>(
  found: ReadonlyArray<Found>,
  repeatedChats: RepeatedChats,
  readChatId: (one: Found) => string | null | undefined,
): Array<Found> {
  const byId = new Map(found.map((one) => [one.id, one]));
  const firstCopies = found.map((one) => {
    const chatId = readChatId(one) ?? "";
    const twinIds = repeatedChats.get(chatId) ?? [];
    const copies = twinIds.map((twinId) => byId.get(one.id.replace(chatId, twinId)));
    return copies.find((copy) => copy !== undefined) ?? one;
  });
  return [...new Set(firstCopies)];
}

/** Something in a chat, whose id contains the id of that chat. */
export interface CopiedItem {
  readonly id: string;
  readonly channelId?: string | undefined;
}

/** Builds a function that gives all copies of one thing in a chat the same name. */
export function createCopyNaming(repeatedChats: RepeatedChats): (item: CopiedItem) => string {
  return ({ id, channelId = "" }) => {
    const [firstCopyId = channelId] = repeatedChats.get(channelId) ?? [];
    return id.replace(channelId, firstCopyId);
  };
}
