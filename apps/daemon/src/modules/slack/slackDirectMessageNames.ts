import { UNNAMED_PERSON } from "../chat/messages/chatMessage.ts";
import { nameChatWithSelf, UNNAMED_CHAT } from "../chat/store/list/unnamedChat.ts";
import type { ParsedSlackConversation, SlackApiDeps, SlackWorkspaceSession } from "./slackApi.ts";
import {
  isSlackNamingPaused,
  readSlackGroupHandles,
  resolveSlackGroupName,
  resolveSlackUserName,
} from "./slackHttp.ts";

/** Slack allows about a hundred lookups a minute, and a pass runs up to twelve times a minute. */
const MAX_NAMED_PER_PASS = 7;

/** Names found so far. Holds nothing for a direct message whose people Slack would not name. */
export type SlackDirectMessageNames = Map<string, string | undefined>;

async function resolveName(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  deps?: SlackApiDeps,
): Promise<string | undefined> {
  const { dmUserId, externalId: channelId, workspaceTeamId } = conv;
  if (dmUserId === undefined) {
    return resolveSlackGroupName({ session, channelId, workspaceTeamId, deps });
  }
  const name = await resolveSlackUserName(session, dmUserId, deps, workspaceTeamId);
  if (name === undefined || name === UNNAMED_PERSON) return undefined;
  return dmUserId === session.userId ? nameChatWithSelf(name) : name;
}

/** Looks up who is in a few more direct messages, latest first, and returns whether any got a name. */
export async function nameSlackDirectMessages(
  session: SlackWorkspaceSession,
  directMessages: ReadonlyArray<ParsedSlackConversation>,
  names: SlackDirectMessageNames,
  deps?: SlackApiDeps,
): Promise<boolean> {
  const unnamed = directMessages.filter((conv) => !names.has(conv.externalId));
  let hasFoundNames = false;
  for (const conv of unnamed.slice(0, MAX_NAMED_PER_PASS)) {
    const name = await resolveName(session, conv, deps);
    if (isSlackNamingPaused(session)) return hasFoundNames;
    names.set(conv.externalId, name);
    hasFoundNames ||= name !== undefined;
  }
  return hasFoundNames;
}

/** What to call a direct message as long as nobody in it has a known name. */
export function describeUnnamedSlackDm(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
): string {
  if (conv.dmUserId === session.userId) return nameChatWithSelf(session.userName);
  if (conv.dmUserId !== undefined) return UNNAMED_CHAT.direct;
  return readSlackGroupHandles(session, conv.name);
}
