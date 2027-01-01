import type { DatabaseSync } from "node:sqlite";

import type { TeamsChatPartner } from "@airdust/shared/chat/teamsLinks";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { findDirectMessage } from "../people/ChatPersonQuery.ts";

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
export function queryTeamsChatWith(
  db: DatabaseSync,
  { personEmail, tenantId }: TeamsChatPartner,
): LinkedChat | undefined {
  const people = sqlAll<{ readonly account_id: string; readonly person_key: string }>(
    db,
    `SELECT p.account_id, p.person_key FROM chat_people p
     JOIN accounts a ON a.id = p.account_id AND a.enabled = 1 AND a.source = 'teams'
     WHERE p.email = ?1 COLLATE NOCASE AND (?2 IS NULL OR a.id LIKE 'teams:' || ?2 || ':%')
     ORDER BY p.account_id`,
    personEmail,
    tenantId ?? null,
  );
  const channelId = people
    .map((person) =>
      findDirectMessage(db, { source: "teams", account_id: person.account_id }, person.person_key),
    )
    .find((id) => id !== undefined);
  return channelId === undefined ? undefined : { channelId, targetId: null, threadParentId: null };
}
