import type { StoreDb } from "../../../store/StoreDb.ts";
import { findChatAppOf } from "../../appModules.ts";
import { shortcodeToEmoji } from "../../emoji/emojiShortcodes.ts";
import { listOwnEmoji } from "../../emoji/store/storedOwnEmoji.ts";
import {
  findUsedReaction,
  type ReactionName,
  readChatReactions,
} from "../store/messages/storedReactions.ts";

/** Whether a used emoji can be a reaction in an account, also before that account is signed in. */
export function canReactWith(accountId: string, emoji: string): boolean {
  return findChatAppOf(accountId)?.reactions.canUse(emoji) ?? true;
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
  const reactions = findChatAppOf(accountId)?.reactions;
  const name = given.replace(/^:|:$/g, "");
  const isOwn = listOwnEmoji(store.db, accountId).names.includes(name);
  if (isOwn && reactions?.isOwnEmojiFirst === true && given === `:${name}:`) {
    return { emoji: given };
  }
  const named = shortcodeToEmoji(name);
  const shown = readChatReactions(store, itemId).find(
    ({ emoji }) => emoji === given || emoji === named,
  );
  if (shown !== undefined) return { emoji: shown.emoji, key: shown.key };
  const isStandard = !named.startsWith(":");
  const sign = reactions?.toShown(isStandard ? named : name);
  if (sign !== undefined) return { emoji: sign };
  if (isOwn) return { emoji: named };
  return findUsedReaction(store, itemId, named);
}
