import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatConversationRef, ChatDriver } from "../chatDriver.ts";
import { requireSendingOn } from "../chatSendFailure.ts";
import { openSlackMessage } from "./slackEdit.ts";
import { slackEmojiToShortcode } from "./slackEmoji.ts";
import {
  isSlackApiError,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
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

/** Changes messages that are in Slack already, as long as sending is on right before the request. */
export function createSlackMessageChanger(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Pick<ChatDriver, "reactionKeyOf" | "setReaction" | "openForEditing" | "deleteMessage"> {
  const requireSending = () => requireSendingOn(store);
  return {
    reactionKeyOf: slackEmojiToShortcode,
    setReaction: (channel, ts, reaction) =>
      setSlackReaction(session, { channel, ts }, reaction, deps),
    openForEditing: (channel, message) =>
      openSlackMessage(session, { ...message, channel }, requireSending, deps),
    deleteMessage: (channel, ts) =>
      deleteSlackMessage(session, { channel, ts }, requireSending, deps),
  };
}
