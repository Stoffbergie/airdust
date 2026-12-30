import type { DatabaseSync } from "node:sqlite";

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
  { chatId, messageId }: { readonly chatId: string; readonly messageId?: string | undefined },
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

/** Finds the Teams chat with the person who has this address, in the accounts that are on. */
export function queryTeamsChatWith(db: DatabaseSync, email: string): LinkedChat | undefined {
  return sqlGet<LinkedChat>(
    db,
    `SELECT c.id AS channelId, NULL AS targetId, NULL AS threadParentId
     FROM chat_people p
     JOIN accounts a ON a.id = p.account_id AND a.enabled = 1 AND a.source = 'teams'
     JOIN identity_endpoints e ON e.account_id = p.account_id AND e.value_norm = p.person_key
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE p.email = ? COLLATE NOCASE
     ORDER BY c.id LIMIT 1`,
    email,
  );
}
