import type { ChatConversationRef, ChatPosition } from "../../chat/sync/chatDriver.ts";
import {
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import { toSlackTs } from "./slackMessage.ts";

/** Moves how far the person has read a Slack conversation. */
export async function markSlackRead(
  session: SlackWorkspaceSession,
  channel: ChatConversationRef,
  upTo: ChatPosition,
  deps?: SlackApiDeps,
): Promise<void> {
  await slackPostForWorkspace({
    method: "conversations.mark",
    session,
    params: { channel: channel.externalId, ts: upTo.externalId ?? toSlackTs(upTo.ms) },
    workspaceTeamId: channel.workspaceTeamId,
    deps,
  });
}

/** Moves how far they have read one thread, the way Slack's own app does. */
export async function markSlackThreadRead(
  session: SlackWorkspaceSession,
  thread: { readonly channel: ChatConversationRef; readonly rootTs: string },
  upTo: ChatPosition,
  deps?: SlackApiDeps,
): Promise<void> {
  await slackPostForWorkspace({
    method: "subscriptions.thread.mark",
    session,
    params: {
      channel: thread.channel.externalId,
      thread_ts: thread.rootTs,
      ts: upTo.externalId ?? toSlackTs(upTo.ms),
      read: "1",
    },
    workspaceTeamId: thread.channel.workspaceTeamId,
    deps,
  });
}
