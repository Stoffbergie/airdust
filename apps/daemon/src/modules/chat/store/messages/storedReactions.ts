// @effect-diagnostics globalDate:off
import type { ChatReactionView } from "@airdust/contracts";

import { parseJsonSafe, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { readReactionKey } from "../../../appModules.ts";
import { SELF_PERSON } from "../../../people/store/personPictures.ts";

/** Longer than a download takes that began before the reaction was set. */
const SETTLES_WITHIN_MS = 30_000;
const setAtMsByItem = new Map<string, number>();

/** What Airdust took some Teams names for before, as it may still be stored. */
const FORMER_EMOJI_BY_KEY = new Map([
  ["laugh", "😂"],
  ["1f4c6_tearoffcalendar", "📆"],
]);

/** What Teams calls an emoji. WhatsApp uses the emoji itself. */
const TEAMS_NAME_RE = /^[\x20-\x7e]+$/;

/** Reads an emoji again that was stored before Airdust knew what its Teams name stands for. */
function withKnownEmoji(reaction: ChatReactionView): ChatReactionView {
  const { emoji, key } = reaction;
  if (key === undefined || !TEAMS_NAME_RE.test(key)) return reaction;
  return emoji === key || emoji === FORMER_EMOJI_BY_KEY.get(key)
    ? { ...reaction, emoji: readReactionKey(key) ?? emoji }
    : reaction;
}

function addUp(a: ChatReactionView, b: ChatReactionView): ChatReactionView {
  const own = b.meReacted ? b : a;
  return {
    ...own,
    count: a.count + b.count,
    by: [...(a.by ?? []), ...(b.by ?? [])],
    times: a.times || b.times ? { ...a.times, ...b.times } : undefined,
  };
}

function parseStoredReactions(stored: string): Array<ChatReactionView> {
  return parseJsonSafe<Array<ChatReactionView>>(stored, []).map(withKnownEmoji);
}

/** Reads stored reactions, counting those together that look the same but differ in name. */
export function parseChatReactions(stored: string): Array<ChatReactionView> {
  const byEmoji = new Map<string, ChatReactionView>();
  for (const reaction of parseStoredReactions(stored)) {
    const same = byEmoji.get(reaction.emoji);
    byEmoji.set(reaction.emoji, same === undefined ? reaction : addUp(same, reaction));
  }
  return [...byEmoji.values()];
}

function readStoredReactions(store: StoreDb, itemId: string): string {
  const row = sqlGet<{ readonly reactions_json: string }>(
    store.db,
    `SELECT reactions_json FROM items WHERE id = ?`,
    itemId,
  );
  return row?.reactions_json ?? "[]";
}

/** Reads the reactions on a message as they are shown. */
export function readChatReactions(store: StoreDb, itemId: string): ReadonlyArray<ChatReactionView> {
  return parseChatReactions(readStoredReactions(store, itemId));
}

/** An emoji as messages show it, and what the chat app calls it when that is known. */
export interface ReactionName {
  readonly emoji: string;
  readonly key?: string | undefined;
}

/**
 * Finds the last time an emoji was a reaction in the account of a message, and in its Slack
 * workspace where that is known. A direct message does not always tell.
 */
export function findUsedReaction(
  store: StoreDb,
  itemId: string,
  emoji: string,
): ReactionName | undefined {
  return sqlGet<ReactionName>(
    store.db,
    `SELECT r.value ->> '$.emoji' AS emoji, r.value ->> '$.key' AS key
     FROM items target
     JOIN containers place ON place.id = target.container_id
     JOIN items i ON i.account_id = target.account_id
     JOIN containers c ON c.id = i.container_id
       AND coalesce(c.meta_json ->> '$.workspaceTeamId' = place.meta_json ->> '$.workspaceTeamId', 1)
     JOIN json_each(i.reactions_json) r
     WHERE target.id = ?1 AND instr(i.reactions_json, ?2) > 0
       AND r.value ->> '$.emoji' = ?2 AND r.value ->> '$.key' IS NOT NULL
     ORDER BY i.created_at DESC LIMIT 1`,
    itemId,
    emoji,
  );
}

const showAgainByItem = new Map<string, () => void>();

/** Keeps a change of the person's own reaction shown while it is on its way, also after a sync. */
export async function whileReactionWaits(
  itemId: string,
  { change, showAgain }: { readonly change: () => Promise<void>; readonly showAgain: () => void },
): Promise<void> {
  showAgainByItem.set(itemId, showAgain);
  try {
    await change();
  } finally {
    if (showAgainByItem.get(itemId) === showAgain) showAgainByItem.delete(itemId);
  }
}

/** Shows a reaction that is still on its way on top of the downloaded ones. */
export function showWaitingReaction(itemId: string): void {
  showAgainByItem.get(itemId)?.();
}

/** Whether the person reacted here just now, so a download may not show it yet. */
export function isOwnReactionSettling(itemId: string): boolean {
  if (showAgainByItem.has(itemId)) return true;
  return Date.now() - (setAtMsByItem.get(itemId) ?? 0) < SETTLES_WITHIN_MS;
}

/** Whether the stored reactions differ from the downloaded ones and were not set here just now. */
export function hasOutdatedReactions(
  store: StoreDb,
  itemId: string,
  downloaded: ReadonlyArray<ChatReactionView>,
): boolean {
  if (isOwnReactionSettling(itemId)) return false;
  return readStoredReactions(store, itemId) !== JSON.stringify(downloaded);
}

/**
 * Only Teams tells when others reacted, so only there a time of the person's own belongs beside
 * them.
 */
function isTeamsMessage(store: StoreDb, itemId: string): boolean {
  const item = sqlGet<{ readonly source: string }>(
    store.db,
    `SELECT source FROM items WHERE id = ?`,
    itemId,
  );
  return item?.source === "teams";
}

function withOwnTime(
  times: ChatReactionView["times"],
  { isOn, atMs = Date.now() }: { readonly isOn: boolean; readonly atMs?: number | undefined },
): ChatReactionView["times"] {
  const { [SELF_PERSON]: _, ...othersTimes } = times ?? {};
  return isOn ? { ...othersTimes, [SELF_PERSON]: atMs } : othersTimes;
}

/** Shows the person's own reaction on a stored message, or takes it away. */
export function setOwnChatReaction(
  store: StoreDb,
  itemId: string,
  own: {
    readonly emoji: string;
    readonly key?: string | undefined;
    readonly isOn: boolean;
    /** When it was added, unless that is now. */
    readonly atMs?: number | undefined;
  },
): void {
  const reactions = parseStoredReactions(readStoredReactions(store, itemId));
  const existing = reactions.find(
    ({ emoji, key }) => emoji === own.emoji && (key ?? own.key) === (own.key ?? key),
  );
  if ((existing?.meReacted ?? false) === own.isOn) return;
  const updated: ChatReactionView = {
    emoji: own.emoji,
    key: existing?.key ?? own.key,
    count: (existing?.count ?? 0) + (own.isOn ? 1 : -1),
    meReacted: own.isOn,
    by: existing?.by,
    times: isTeamsMessage(store, itemId) ? withOwnTime(existing?.times, own) : existing?.times,
  };
  const next =
    existing === undefined
      ? [...reactions, updated]
      : reactions.map((reaction) => (reaction === existing ? updated : reaction));
  store.db
    .prepare(`UPDATE items SET reactions_json = ? WHERE id = ?`)
    .run(JSON.stringify(next.filter((reaction) => reaction.count > 0)), itemId);
  setAtMsByItem.set(itemId, Date.now());
  store.bumpRevision();
}
