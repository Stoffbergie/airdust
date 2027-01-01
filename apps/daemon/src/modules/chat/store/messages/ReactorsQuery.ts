import type { DatabaseSync } from "node:sqlite";

import type { ChatReactorsView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { sqlGet } from "../../../../store/queryRows.ts";
import { readPersonPictureUrl, SELF_PERSON } from "../../../people/store/personPictures.ts";
import { readPersonNames } from "../people/storedChatPeople.ts";
import { type ChatClock, formatChatSince } from "./chatTimeLabels.ts";
import { parseChatReactions } from "./storedReactions.ts";

interface ReactedMessageRow {
  readonly account_id: string;
  readonly container_id: string;
  readonly reactions_json: string;
}

/** The picture of a person, or the one their account came with. */
function readPictureUrl(db: DatabaseSync, accountId: string, id: string): string | undefined {
  const picture = readPersonPictureUrl(db, accountId, id);
  if (picture !== undefined) return picture;
  const endpoint = sqlGet<{ readonly avatar_url: string }>(
    db,
    `SELECT avatar_url FROM identity_endpoints
     WHERE account_id = ? AND lower(value_norm) = ? AND avatar_url IS NOT NULL LIMIT 1`,
    accountId,
    id,
  );
  return endpoint?.avatar_url;
}

/** Lists who gave a message one reaction, the person first, and when as far as that is told. */
export function queryReactors(
  db: DatabaseSync,
  { itemId, emoji }: { readonly itemId: string; readonly emoji: string },
  clock: ChatClock,
): ChatReactorsView | undefined {
  const row = sqlGet<ReactedMessageRow>(
    db,
    `SELECT account_id, container_id, reactions_json FROM items WHERE id = ?`,
    itemId,
  );
  if (row === undefined) return undefined;
  const reaction = parseChatReactions(row.reactions_json).find((one) => one.emoji === emoji);
  if (reaction === undefined) return undefined;
  const { by = [], times = {}, meReacted, count } = reaction;
  const accountId = row.account_id;
  const names = readPersonNames(db, { accountId, chatId: row.container_id }, by);
  const known = [...new Set(by)].flatMap((id) => {
    const name = names.get(id);
    return name === undefined ? [] : [{ id, name }];
  });
  const people = meReacted ? [{ id: SELF_PERSON, name: "You" }, ...known] : known;
  return {
    people: people.map(({ id, name }) => {
      const atMs = times[id];
      return {
        id,
        name,
        ...buildSenderVisual(name),
        avatarUrl: readPictureUrl(db, accountId, id),
        reactedAt: atMs === undefined ? undefined : formatChatSince(atMs, clock),
      };
    }),
    unnamed: Math.max(0, count - people.length),
  };
}
