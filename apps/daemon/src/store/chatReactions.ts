import type { ChatReactionView } from "@airdust/contracts";

import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Reads the reactions on a stored message. */
export function readChatReactions(store: StoreDb, itemId: string): ReadonlyArray<ChatReactionView> {
  const row = sqlGet<{ readonly reactions_json: string }>(
    store.db,
    `SELECT reactions_json FROM items WHERE id = ?`,
    itemId,
  );
  return parseJsonSafe<ReadonlyArray<ChatReactionView>>(row?.reactions_json ?? "[]", []);
}

/** Shows the person's own reaction on a stored message, or takes it away. */
export function setOwnChatReaction(
  store: StoreDb,
  itemId: string,
  own: { readonly emoji: string; readonly key?: string | undefined; readonly isOn: boolean },
): void {
  const reactions = readChatReactions(store, itemId);
  const existing = reactions.find((reaction) => reaction.emoji === own.emoji);
  if ((existing?.meReacted ?? false) === own.isOn) return;
  const updated: ChatReactionView = {
    emoji: own.emoji,
    key: existing?.key ?? own.key,
    count: (existing?.count ?? 0) + (own.isOn ? 1 : -1),
    meReacted: own.isOn,
  };
  const next =
    existing === undefined
      ? [...reactions, updated]
      : reactions.map((reaction) => (reaction === existing ? updated : reaction));
  store.db
    .prepare(`UPDATE items SET reactions_json = ? WHERE id = ?`)
    .run(JSON.stringify(next.filter((reaction) => reaction.count > 0)), itemId);
  store.bumpRevision();
}
