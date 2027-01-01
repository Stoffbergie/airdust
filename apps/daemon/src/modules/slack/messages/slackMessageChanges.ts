import type { ChatConversationRef, ChatDriver } from "../../chat/sync/chatDriver.ts";
import { emojiToShortcode } from "../../emoji/emojiShortcodes.ts";
import { isSlackApiError } from "../slackApiError.ts";
import {
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import { openSlackMessage } from "./slackEdit.ts";
import { setSlackReaction } from "./slackReactions.ts";

/** Deletes a message the signed-in person wrote in Slack. One that is gone already is fine. */
async function deleteSlackMessage(
  session: SlackWorkspaceSession,
  message: { readonly channel: ChatConversationRef; readonly ts: string },
  beforeAttempt: () => void,
  deps?: SlackApiDeps,
): Promise<void> {
  try {
    await slackPostForWorkspace({
      method: "chat.delete",
      session,
      params: { channel: message.channel.externalId, ts: message.ts },
      workspaceTeamId: message.channel.workspaceTeamId,
      deps,
      beforeAttempt,
    });
  } catch (err) {
    if (!isSlackApiError(err) || err.code !== "message_not_found") throw err;
  }
}

/** Changes messages that are in Slack already. */
export function createSlackMessageChanger(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Pick<ChatDriver, "reactionKeyOf" | "setReaction" | "openForEditing" | "deleteMessage"> {
  return {
    reactionKeyOf: emojiToShortcode,
    setReaction: (channel, ts, reaction) =>
      setSlackReaction(session, { channel, ts }, reaction, deps),
    openForEditing: (channel, message, beforeAttempt) =>
      openSlackMessage(session, { ...message, channel }, beforeAttempt, deps),
    deleteMessage: (channel, ts, beforeAttempt) =>
      deleteSlackMessage(session, { channel, ts }, beforeAttempt, deps),
  };
}
