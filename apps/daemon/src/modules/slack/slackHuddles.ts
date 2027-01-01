// @effect-diagnostics globalDate:off
import {
  forgetStartedCall,
  noteCallMessage,
  rememberStartedCall,
} from "../calls/store/incomingCalls.ts";
import { buildChatContainerId } from "../chat/store/list/chatContainerStore.ts";
import { buildChatMessageId } from "../chat/store/messages/chatMessageStore.ts";
import {
  asRecord,
  asRecords,
  asString,
  resolveSlackTeamScope,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

interface HuddlePlace {
  readonly session: SlackWorkspaceSession;
  readonly channelId: string;
  readonly workspaceTeamId?: string | undefined;
}

/** Whether the person started, joined or declined it. */
function isAnswered(room: Record<string, unknown>, userId: string): boolean {
  const people = Array.isArray(room["participant_history"]) ? room["participant_history"] : [];
  const isOwn = room["created_by"] === userId;
  return isOwn || room["was_rejected"] === true || people.includes(userId);
}

/** Whether it no longer waits for the person, who was not in it. */
function isOver(room: Record<string, unknown>): boolean {
  const hasEnded = room["has_ended"] === true || Number(room["date_end"] ?? 0) > 0;
  return hasEnded || room["was_missed"] === true;
}

/**
 * Notices huddles in the messages of a conversation: Slack puts the state of one in its message.
 * Returns whether one started, changed or stopped waiting for the person.
 */
export function noteSlackHuddles(messages: unknown, place: HuddlePlace): boolean {
  const { session, channelId, workspaceTeamId } = place;
  const teamId = resolveSlackTeamScope(session, workspaceTeamId) ?? session.teamId;
  const { accountId } = session;
  const chat = { source: "slack", accountId, containerExternalId: channelId } as const;
  let hasNews = false;
  for (const message of asRecords(messages)) {
    const room = asRecord(message["room"]);
    const roomId = asString(room["id"]);
    if (message["subtype"] !== "huddle_thread" || roomId.length === 0) continue;
    noteCallMessage(buildChatMessageId(chat, asString(message["ts"])));
    const id = `${accountId}:${roomId}`;
    if (isAnswered(room, session.userId)) {
      hasNews = forgetStartedCall(id) || hasNews;
      continue;
    }
    const call = {
      id,
      accountId,
      containerId: buildChatContainerId(accountId, channelId),
      callerId: asString(room["created_by"]),
      isInvited: Object.hasOwn(asRecord(room["pending_invitees"]), session.userId),
      startedAtMs: Number(room["date_start"]) * 1000,
      isOver: isOver(room),
      url: `https://app.slack.com/huddle/${teamId}/${channelId}`,
    };
    hasNews = rememberStartedCall(call, Date.now()) || hasNews;
  }
  return hasNews;
}
