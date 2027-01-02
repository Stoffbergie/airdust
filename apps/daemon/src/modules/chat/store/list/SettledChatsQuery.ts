import type { DatabaseSync } from "node:sqlite";

import type { InboxItemView } from "@airdust/contracts";
import { describeSettledTime } from "@airdust/shared/inbox/settledTime";

import { filterByIds, sqlAll } from "../../../../store/queryRows.ts";
import {
  IS_IN_INBOX_SQL,
  type ListedRowSql,
  mapInboxRow,
  type PlacedInboxItem,
} from "../../../inbox/store/InboxQueries.ts";
import { buildInboxSelect } from "../../../inbox/store/inboxSelect.ts";
import { findPicturesFor } from "../../../people/store/personPictures.ts";
import type { ChatClock } from "../messages/chatTimeLabels.ts";
import { CHAT_INBOX_PREFIX, CHATS_WITHOUT_ROW_SQL } from "./chatsWithoutRow.ts";
import { REPEATED_CHATS_SQL } from "./repeatedChats.ts";
import { buildNewestMessageRows, IS_UNREAD_IN_SETTLED_SQL } from "./settledChatRows.ts";

/**
 * Chats with a row that is put away, or that the inbox leaves out because its app is quiet. One
 * that was deleted is gone until something new comes in.
 */
export const IS_SETTLED_CHAT_SQL = `i.id LIKE 'chat-inbox:%' AND EXISTS (
    SELECT 1 FROM containers c WHERE c.id = i.channel_id AND c.is_included = 1)
  AND i.channel_id NOT IN (${REPEATED_CHATS_SQL})
  AND (i.state NOT IN ('open', 'snoozed', 'deleted')
    OR (i.state = 'open' AND NOT (${IS_IN_INBOX_SQL})))`;

interface SettledRowSql extends ListedRowSql {
  readonly is_unread: number;
}

/**
 * Reads the chats that are not in the inbox, archived ones too, by when something was last written
 * in them, or only those of certain inbox rows. A snooze that ended counts only while the chat is
 * in the inbox.
 */
export function readSettledChats(
  db: DatabaseSync,
  options: { readonly accountIds: ReadonlyArray<string>; readonly clock: ChatClock },
  rowIds?: ReadonlyArray<string>,
): ReadonlyArray<PlacedInboxItem> {
  const { accountIds, clock } = options;
  const byRow = filterByIds("i.id", rowIds);
  const byChat = filterByIds(
    "c.id",
    rowIds?.map((id) => id.slice(CHAT_INBOX_PREFIX.length)),
  );
  const isOfAccount = "i.account_id IN (SELECT value FROM json_each(?))";
  const putAway = `SELECT i.* FROM inbox_items i WHERE ${IS_SETTLED_CHAT_SQL} ${byRow.sql}`;
  const withoutRow = `${CHATS_WITHOUT_ROW_SQL} ${byChat.sql}`;
  const selectNewest = (rowsFrom: string) =>
    `${buildInboxSelect(true, `(${buildNewestMessageRows(rowsFrom)})`)} WHERE ${isOfAccount}`;
  const accounts = JSON.stringify(accountIds);
  const rows = sqlAll<SettledRowSql>(
    db,
    `SELECT row.*, row.arrived_at AS came_at, ${IS_UNREAD_IN_SETTLED_SQL} AS is_unread
     FROM (${selectNewest(putAway)} UNION ALL ${selectNewest(withoutRow)}) row
     ORDER BY came_at DESC, id`,
    ...byRow.params,
    accounts,
    ...byChat.params,
    accounts,
  );
  const findPicture = findPicturesFor(db, rowIds);
  return rows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    targetId: row.target_id,
    cameAt: row.came_at,
    item: {
      ...mapInboxRow({ ...row, unread: 0 }, undefined, findPicture),
      ...describeSettledTime(row.came_at, clock),
      hasUnreadInSettled: row.is_unread === 1 || undefined,
    },
  }));
}

/** Reads one of those chats by the id of its inbox row, also when it has no stored one. */
export function readSettledChat(
  db: DatabaseSync,
  inboxId: string,
  clock: ChatClock,
): InboxItemView | undefined {
  const accounts = sqlAll<{ readonly id: string }>(db, `SELECT id FROM accounts WHERE enabled = 1`);
  const accountIds = accounts.map(({ id }) => id);
  return readSettledChats(db, { accountIds, clock }, [inboxId])[0]?.item;
}
