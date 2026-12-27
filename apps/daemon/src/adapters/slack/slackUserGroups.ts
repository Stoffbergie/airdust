// @effect-diagnostics globalDate:off
import { readRetryAfterMs } from "../chatProblem.ts";
import {
  asRecord,
  asString,
  isWithoutSlackAnswer,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import {
  readSlackUserGroup,
  type SlackUserGroup,
  slackUserGroupCache,
  UNNAMED_GROUP,
} from "./slackUserGroupCache.ts";

const FAILED_PAUSE_MS = 5 * 60_000;
const LIST_FRESH_MS = 10 * 60_000;

const UNKNOWN_GROUP: SlackUserGroup = { handle: UNNAMED_GROUP, isOwn: false };

const { groups: knownGroups, pendingLists, freshUntilMs, pausedUntilMs } = slackUserGroupCache;

/** Whether an id Slack puts in a message names a group and not a person. */
export function isSlackUserGroupId(id: string): boolean {
  return id.startsWith("S");
}

async function listUserGroups(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<void> {
  const params = { include_users: "true", include_disabled: "true" };
  const method = "usergroups.list";
  const data = await slackPostForWorkspace({ method, session, params, workspaceTeamId, deps });
  const groups = Array.isArray(data["usergroups"]) ? data["usergroups"].map(asRecord) : [];
  for (const group of groups) {
    const handle = asString(group["handle"]) || asString(group["name"]);
    if (handle.length === 0) continue;
    const isOwn = Array.isArray(group["users"]) && group["users"].includes(session.userId);
    knownGroups.set(`${session.accountId}:${asString(group["id"])}`, { handle, isOwn });
  }
}

/** Shares one request among the messages that are read side by side. */
async function listUserGroupsOnce(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<void> {
  const key = `${session.accountId}:${workspaceTeamId ?? ""}`;
  const pending = pendingLists.get(key);
  if (pending !== undefined) return pending;
  const run = listUserGroups(session, deps, workspaceTeamId).finally(() =>
    pendingLists.delete(key),
  );
  pendingLists.set(key, run);
  return run;
}

/**
 * Finds a group that a message mentions, as it was last known while Slack cannot say. Returns
 * nothing when it was never known.
 */
export async function resolveSlackUserGroup(
  session: SlackWorkspaceSession,
  groupId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<SlackUserGroup | undefined> {
  const { accountId } = session;
  const known = readSlackUserGroup(accountId, groupId);
  const listKey = `${accountId}:${workspaceTeamId ?? ""}`;
  const isFresh = known !== undefined && Date.now() < (freshUntilMs.get(listKey) ?? 0);
  if (isFresh || Date.now() < (pausedUntilMs.get(accountId) ?? 0)) return known;
  try {
    await listUserGroupsOnce(session, deps, workspaceTeamId);
  } catch (err) {
    if (isWithoutSlackAnswer(err)) {
      const waitMs = Math.max(FAILED_PAUSE_MS, readRetryAfterMs(err));
      pausedUntilMs.set(accountId, Date.now() + waitMs);
      return known;
    }
  }
  freshUntilMs.set(listKey, Date.now() + LIST_FRESH_MS);
  const group = readSlackUserGroup(accountId, groupId) ?? UNKNOWN_GROUP;
  knownGroups.set(`${accountId}:${groupId}`, group);
  return group;
}
