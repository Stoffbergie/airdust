import { UNSENT_SQL } from "./chatDelivery.ts";

const CANNOT_BE_READ_SQL = `'reconnect_required', 'permission_required', 'degraded'`;

/** Higher for an account that can be read, then for a whole organisation. */
function buildRankSql(account: string): string {
  return `(IIF(${account}.freshness IN (${CANNOT_BE_READ_SQL}), 0, 2) +
    (${account}.meta_json ->> '$.teamId' = ${account}.meta_json ->> '$.enterpriseId'))`;
}

/**
 * SQL listing the chats that lists leave out because they show under another account. Slack lists
 * the chats of an organisation there and again in each workspace the person signed in to, and says
 * only in the organisation how far they were read. A chat with an unsent message always shows.
 */
export const REPEATED_CHATS_SQL = `SELECT c.id FROM accounts here
  JOIN accounts other ON other.source = 'slack' AND other.enabled = 1
    AND other.meta_json ->> '$.enterpriseId' = here.meta_json ->> '$.enterpriseId'
    AND other.meta_json ->> '$.userId' = here.meta_json ->> '$.userId'
  JOIN containers c ON c.account_id = here.id
  JOIN containers twin ON twin.id = other.id || ':' || c.external_id
    AND (twin.is_included, ${buildRankSql("other")}, here.id)
      > (c.is_included, ${buildRankSql("here")}, other.id)
  WHERE here.source = 'slack'
    AND NOT EXISTS (${UNSENT_SQL} AND unsent.container_id = c.id)`;
