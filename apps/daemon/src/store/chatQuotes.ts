import type { DatabaseSync } from "node:sqlite";

import type { ChatBodyBlock } from "@airdust/contracts";

import { sqlGet } from "./queryRows.ts";

/** A block as it is stored. A quote then has the id its provider gave the message it repeats. */
export interface StoredChatBlock extends ChatBodyBlock {
  readonly quotedExternalId?: string | undefined;
}

/** The local id of a Teams message. Quotes hold only the part Teams gives. */
function toMessageId(channelId: string, externalId: string): string {
  return `teams-msg:${channelId}:${externalId}`;
}

/**
 * Makes the quotes in a conversation lead to the message they repeat. One that is neither stored
 * nor older than what is stored was deleted, and leads nowhere. Teams numbers messages by the
 * moment they were sent.
 */
export function createQuoteLinker(
  db: DatabaseSync,
  channelId: string,
): (blocks: ReadonlyArray<StoredChatBlock>) => ReadonlyArray<ChatBodyBlock> {
  const linkQuote = ({ quotedExternalId, ...block }: StoredChatBlock): ChatBodyBlock => {
    if (quotedExternalId === undefined) return block;
    const messageId = toMessageId(channelId, quotedExternalId);
    const found = sqlGet(
      db,
      `SELECT 1 FROM containers c
       WHERE c.id = ?1 AND (json_extract(c.meta_json, '$.completeFromMs') > ?3
         OR EXISTS (SELECT 1 FROM items i WHERE i.id = ?2 AND i.container_id = c.id))`,
      channelId,
      messageId,
      Number(quotedExternalId),
    );
    return found === undefined ? block : { ...block, quotedMessageId: messageId };
  };
  return (blocks) => blocks.map(linkQuote);
}
