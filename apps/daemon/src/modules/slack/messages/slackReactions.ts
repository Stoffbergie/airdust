import type { ChatConversationRef, ChatReactionChange } from "../../chat/sync/chatDriver.ts";
import { isSlackApiError } from "../slackApiError.ts";
import {
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";

/** Adds or removes the signed-in person's reaction on a Slack message. */
export async function setSlackReaction(
  session: SlackWorkspaceSession,
  message: { readonly channel: ChatConversationRef; readonly ts: string },
  reaction: ChatReactionChange,
  deps?: SlackApiDeps,
): Promise<void> {
  try {
    await slackPostForWorkspace({
      method: reaction.isOn ? "reactions.add" : "reactions.remove",
      session,
      params: {
        channel: message.channel.externalId,
        timestamp: message.ts,
        name: reaction.key,
      },
      workspaceTeamId: message.channel.workspaceTeamId,
      deps,
      beforeAttempt: reaction.beforeAttempt,
    });
  } catch (err) {
    const wasDoneAlready = reaction.isOn ? "already_reacted" : "no_reaction";
    if (!isSlackApiError(err) || err.code !== wasDoneAlready) throw err;
  }
}
