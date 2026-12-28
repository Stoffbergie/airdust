// @effect-diagnostics globalDate:off
import { forgetStartedCall, rememberStartedCall } from "../../store/incomingCalls.ts";
import { buildChatContainerId } from "../chatContainerStore.ts";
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

/** Whether nobody waits for the person: it is over, or they started, joined, declined or missed it. */
function isSettled(room: Record<string, unknown>, userId: string): boolean {
  const people = Array.isArray(room["participant_history"]) ? room["participant_history"] : [];
  const isOver = room["has_ended"] === true || Number(room["date_end"] ?? 0) > 0;
  const isAnswered = room["was_rejected"] === true || room["was_missed"] === true;
  return isOver || isAnswered || room["created_by"] === userId || people.includes(userId);
}

/**
 * Notices huddles in the messages of a conversation: Slack puts the state of one in its message.
 * Returns whether one started, changed or stopped waiting for the person.
 */
export function noteSlackHuddles(messages: unknown, place: HuddlePlace): boolean {
  const { session, channelId, workspaceTeamId } = place;
  const teamId = resolveSlackTeamScope(session, workspaceTeamId) ?? session.teamId;
  let hasNews = false;
  for (const message of asRecords(messages)) {
    const room = asRecord(message["room"]);
    const roomId = asString(room["id"]);
    if (message["subtype"] !== "huddle_thread" || roomId.length === 0) continue;
    const id = `${session.accountId}:${roomId}`;
    if (isSettled(room, session.userId)) {
      hasNews = forgetStartedCall(id) || hasNews;
      continue;
    }
    const call = {
      id,
      accountId: session.accountId,
      containerId: buildChatContainerId(session.accountId, channelId),
      callerId: asString(room["created_by"]),
      isInvited: Object.hasOwn(asRecord(room["pending_invitees"]), session.userId),
      startedAtMs: Number(room["date_start"]) * 1000,
      url: `https://app.slack.com/huddle/${teamId}/${channelId}`,
    };
    hasNews = rememberStartedCall(call, Date.now()) || hasNews;
  }
  return hasNews;
}
