import type { DatabaseSync } from "node:sqlite";

import { filterByIds, sqlAll } from "../../../store/queryRows.ts";
import type { ChatClock } from "../../chat/store/messages/chatTimeLabels.ts";
import { findPicturesFor } from "../../people/store/personPictures.ts";
import { mapInboxRow, type PlacedInboxItem } from "./InboxQueries.ts";
import { type InboxRowSql, SHOWN_SELECT } from "./inboxSelect.ts";

/**
 * Reads the settled mail and invitations that their flag keeps in the list, all of them or only
 * those with certain ids. Mail that was only ever flagged in Apple Mail is not among them, as years
 * of old mail can be.
 */
export function readKeptByFlag(
  db: DatabaseSync,
  { accountIds, clock }: { readonly accountIds: ReadonlyArray<string>; readonly clock: ChatClock },
  ids?: ReadonlyArray<string>,
): ReadonlyArray<PlacedInboxItem> {
  const filter = filterByIds("i.id", ids);
  const rows = sqlAll<InboxRowSql>(
    db,
    `${SHOWN_SELECT} WHERE (i.kind = 'calendar' OR (i.kind = 'mail' AND t.is_flag_kept = 1))
       AND i.flagged = 1 AND +i.state = 'settled'
       AND i.account_id IN (SELECT value FROM json_each(?)) ${filter.sql}`,
    JSON.stringify(accountIds),
    ...filter.params,
  );
  const findPicture = findPicturesFor(db, ids);
  const liveNowMs = clock.useUtc ? undefined : clock.nowMs;
  return rows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    targetId: row.target_id,
    cameAt: row.arrived_at,
    item: mapInboxRow({ ...row, unread: 0 }, liveNowMs, findPicture),
  }));
}
