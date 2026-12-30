import { findUsedReaction, type ReactionName, readChatReactions } from "../store/chatReactions.ts";
import { listOwnEmoji } from "../store/ownEmoji.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { toShownEmoji } from "./emojiLook.ts";
import { slackEmojiToShortcode, slackShortcodeToEmoji } from "./slack/slackEmoji.ts";
import { teamsEmojiToReactionKey, teamsReactionKeyToEmoji } from "./teams/teamsReactions.ts";

/** Whether a used emoji can be a reaction in an account, also before that account is signed in. */
export function canReactWith(accountId: string, emoji: string): boolean {
  const isOwn = /^:[^:\s]+:$/.test(emoji);
  if (accountId.startsWith("teams:")) return isOwn || teamsEmojiToReactionKey(emoji) !== undefined;
  if (accountId.startsWith("slack:")) return slackEmojiToShortcode(emoji) !== undefined;
  return true;
}

/** Writes a sign the way messages show it, as ❤ is also typed without asking for its colour. */
function toShownSign(accountId: string, sign: string): string | undefined {
  if (accountId.startsWith("teams:")) {
    const key = teamsEmojiToReactionKey(sign);
    return key === undefined ? undefined : teamsReactionKeyToEmoji(key);
  }
  if (accountId.startsWith("whatsapp:")) return toShownEmoji(sign);
  const shortcode = slackEmojiToShortcode(sign);
  return shortcode === undefined ? undefined : slackShortcodeToEmoji(shortcode);
}

/**
 * Finds the emoji that is meant by a sign or by a name, with or without colons, the way messages
 * show it. Nothing when it cannot be a reaction to this message. Teams only tells what it calls an
 * emoji of a company where one was used, so that name comes along.
 */
export function findReactionEmoji(
  store: StoreDb,
  message: { readonly accountId: string; readonly itemId: string },
  given: string,
): ReactionName | undefined {
  const { accountId, itemId } = message;
  const name = given.replace(/^:|:$/g, "");
  const isOwn = listOwnEmoji(store.db, accountId).names.includes(name);
  if (isOwn && accountId.startsWith("teams:") && given === `:${name}:`) return { emoji: given };
  const named = slackShortcodeToEmoji(name);
  const shown = readChatReactions(store, itemId).find(
    ({ emoji }) => emoji === given || emoji === named,
  );
  if (shown !== undefined) return { emoji: shown.emoji, key: shown.key };
  const isStandard = !named.startsWith(":");
  const sign = toShownSign(accountId, isStandard ? named : name);
  if (sign !== undefined) return { emoji: sign };
  if (isOwn) return { emoji: named };
  return findUsedReaction(store, itemId, named);
}
