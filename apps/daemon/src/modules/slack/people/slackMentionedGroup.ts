import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ChatDriver, ChatGroupFacts, ChatGroupQuestion } from "../../chat/sync/chatDriver.ts";
import {
  fetchStoredSlackMessage,
  STORED_SLACK_MESSAGE_SQL,
  type StoredSlackMessage,
} from "../messages/slackStoredMessage.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "../slackHttp.ts";
import { listSlackUserGroupIds, UNNAMED_GROUP } from "./slackUserGroupCache.ts";
import { resolveSlackUserGroup } from "./slackUserGroups.ts";

const GROUP_ID = /(?:subteam\^|"usergroup_id":")(S[A-Z0-9]+)/g;

/**
 * Lists the ids of the groups a message mentions. Only its words are stored, and those do not say
 * which group it is, so Slack is asked for the message itself.
 */
async function listMentionedGroupIds(
  store: StoreDb,
  session: SlackWorkspaceSession,
  messageId: string,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<string>> {
  const row = sqlGet<StoredSlackMessage>(
    store.db,
    `${STORED_SLACK_MESSAGE_SQL} WHERE id = ? AND account_id = ?`,
    messageId,
    session.accountId,
  );
  if (row === undefined) return [];
  const raw = JSON.stringify((await fetchStoredSlackMessage(session, row, deps)) ?? "");
  return [...new Set([...raw.matchAll(GROUP_ID)].map(([, id = ""]) => id))];
}

/** Finds the group a message mentions, and who is in it. */
async function fetchMentionedGroup(
  store: StoreDb,
  session: SlackWorkspaceSession,
  { handle, messageId, workspaceTeamId }: ChatGroupQuestion,
  deps?: SlackApiDeps,
): Promise<ChatGroupFacts | undefined> {
  const knownIds = listSlackUserGroupIds(session.accountId, handle);
  const isCertain = knownIds.length === 1 && handle !== UNNAMED_GROUP;
  const groupIds = isCertain
    ? knownIds
    : await listMentionedGroupIds(store, session, messageId, deps);
  for (const groupId of groupIds) {
    const group = await resolveSlackUserGroup(session, groupId, deps, workspaceTeamId);
    if (group?.handle === handle || groupIds.length === 1) return group;
  }
  return undefined;
}

export function createSlackGroupReader(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Pick<ChatDriver, "fetchMentionedGroup"> {
  return {
    fetchMentionedGroup: (question) => fetchMentionedGroup(store, session, question, deps),
  };
}
