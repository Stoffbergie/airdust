import type { ChatSourceId } from "@airdust/contracts";

import { sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Whether a person of a chat is the one whose account it is. */
export function isOwnAuthorKey(
  account: { readonly account_id: string; readonly source: ChatSourceId },
  personKey: string,
): boolean {
  const ownSuffix = account.account_id.toLowerCase().split(":").at(-1) ?? "";
  if (ownSuffix.length === 0) return false;
  const ownAuthorKey = account.source === "teams" ? `8:orgid:${ownSuffix}` : ownSuffix;
  return personKey === ownAuthorKey;
}

/** Whether a direct message in Teams or Slack is the one a person has with themselves. */
export function isOwnDirectMessage(chat: {
  readonly account_id: string;
  readonly source: ChatSourceId;
  /** Whose direct message it is, as the account knows them. */
  readonly peer: string | null;
}): boolean {
  if (chat.peer === null || (chat.source !== "teams" && chat.source !== "slack")) return false;
  return isOwnAuthorKey(chat, chat.peer);
}

/** Whether this is the chat a person has with themselves, so that nobody else gets what is sent. */
export function isChatWithSelf(store: StoreDb, channelId: string): boolean {
  const chat = sqlGet<{
    readonly account_id: string;
    readonly source: ChatSourceId;
    readonly peer: string;
  }>(
    store.db,
    `SELECT c.account_id, c.source, lower(e.value_norm) AS peer FROM containers c
     JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.id = ? AND c.kind = 'dm'`,
    channelId,
  );
  return chat !== undefined && isOwnDirectMessage(chat);
}
