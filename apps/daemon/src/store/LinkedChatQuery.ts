import type { DatabaseSync } from "node:sqlite";

import type { TeamsPlace } from "@airdust/shared/teamsLinks";

import { sqlGet } from "./queryRows.ts";

/** Where Airdust shows the chat or message of a link. */
export interface LinkedChat {
  readonly channelId: string;
  readonly targetId: string | null;
  readonly threadParentId: string | null;
}

/**
 * Finds the chat a Teams link leads to in the accounts that are on. Nothing when Airdust does not
 * show it, or does not have the message that the link names.
 */
export function queryLinkedTeamsChat(
  db: DatabaseSync,
  { chatId, messageId }: TeamsPlace,
): LinkedChat | undefined {
  return sqlGet<LinkedChat>(
    db,
    `SELECT c.id AS channelId, i.id AS targetId, i.parent_item_id AS threadParentId
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     LEFT JOIN items i ON i.container_id = c.id AND i.external_id = ?2
     WHERE c.source = 'teams' AND c.external_id = ?1 AND c.is_included = 1
       AND (?2 IS NULL OR i.id IS NOT NULL)
     ORDER BY c.id LIMIT 1`,
    chatId,
    messageId ?? null,
  );
}
