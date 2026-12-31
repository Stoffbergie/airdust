/**
 * What a mention has instead of the id of a person when it reaches everyone in its chat. In Slack
 * `here` is everyone who is active. Teams has `channel` in a channel and `everyone` in a group
 * chat.
 */
const EVERYONE_IDS = ["here", "channel", "everyone"] as const;
export type EveryoneMentionId = (typeof EVERYONE_IDS)[number];

/** Whether a mention reaches everyone in its chat instead of naming somebody. */
export function isEveryoneMention(mentionId: string | undefined): mentionId is EveryoneMentionId {
  return EVERYONE_IDS.some((id) => id === mentionId);
}
