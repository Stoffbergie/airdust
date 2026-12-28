import { slackEmojiToShortcode } from "./slack/slackEmoji.ts";
import { teamsEmojiToReactionKey } from "./teams/teamsReactions.ts";

/** Whether an emoji can be a reaction in an account, also before that account is signed in. */
export function canReactWith(accountId: string, emoji: string): boolean {
  if (accountId.startsWith("teams:")) return teamsEmojiToReactionKey(emoji) !== undefined;
  if (accountId.startsWith("slack:")) return slackEmojiToShortcode(emoji) !== undefined;
  return !accountId.startsWith("whatsapp:");
}
