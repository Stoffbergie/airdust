import { readChatReactions } from "../store/chatReactions.ts";
import { listOwnEmoji } from "../store/ownEmoji.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { slackEmojiToShortcode, slackShortcodeToEmoji } from "./slack/slackEmoji.ts";
import { teamsEmojiToReactionKey, teamsReactionKeyToEmoji } from "./teams/teamsReactions.ts";

/** Whether an emoji can be a reaction in an account, also before that account is signed in. */
export function canReactWith(accountId: string, emoji: string): boolean {
  if (accountId.startsWith("teams:")) return teamsEmojiToReactionKey(emoji) !== undefined;
  if (accountId.startsWith("slack:")) return slackEmojiToShortcode(emoji) !== undefined;
  return true;
}

/** Writes a sign the way messages show it, as ❤ is also typed without asking for its colour. */
function toShownSign(accountId: string, sign: string): string | undefined {
  if (accountId.startsWith("teams:")) {
    const key = teamsEmojiToReactionKey(sign);
    return key === undefined ? undefined : teamsReactionKeyToEmoji(key);
  }
  const shortcode = slackEmojiToShortcode(sign);
  return shortcode === undefined ? undefined : slackShortcodeToEmoji(shortcode);
}

/**
 * Finds the emoji that is meant by a sign or by a name, with or without colons, the way messages
 * show it. Nothing when it cannot be a reaction to this message.
 */
export function findReactionEmoji(
  store: StoreDb,
  message: { readonly accountId: string; readonly itemId: string },
  given: string,
): string | undefined {
  const { accountId, itemId } = message;
  const name = given.replace(/^:|:$/g, "");
  const named = slackShortcodeToEmoji(name);
  const shown = readChatReactions(store, itemId).find(
    ({ emoji }) => emoji === given || emoji === named,
  );
  if (shown !== undefined) return shown.emoji;
  const isStandard = !named.startsWith(":");
  if (isStandard) return toShownSign(accountId, named);
  if (listOwnEmoji(store.db, accountId).names.includes(name)) return named;
  return toShownSign(accountId, name);
}
