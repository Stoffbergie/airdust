// @effect-diagnostics globalDate:off
import { readRetryAfterMs } from "../../chat/sync/chatProblem.ts";
import { isSlackApiError } from "../slackApiError.ts";
import {
  asRecords,
  asString,
  isWithoutSlackAnswer,
  type SlackApiDeps,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import {
  readSlackUserGroup,
  type SlackUserGroup,
  slackUserGroupCache,
  UNNAMED_GROUP,
} from "./slackUserGroupCache.ts";

const FAILED_PAUSE_MS = 5 * 60_000;
const FRESH_MS = 10 * 60_000;
const WITH_PEOPLE = { include_users: "true", include_disabled: "true" };

const UNKNOWN_GROUP: SlackUserGroup = {
  handle: UNNAMED_GROUP,
  isOwn: false,
  name: "",
  description: "",
  personIds: [],
};

const { groups: knownGroups, pendingRequests, freshUntilMs, pausedUntilMs } = slackUserGroupCache;

/** Whether an id Slack puts in a message names a group and not a person. */
export function isSlackUserGroupId(id: string): boolean {
  return id.startsWith("S");
}

function isFresh(key: string): boolean {
  return Date.now() < (freshUntilMs.get(key) ?? 0);
}

function rememberGroup(accountId: string, groupId: string, group: SlackUserGroup): void {
  const key = `${accountId}:${groupId}`;
  knownGroups.set(key, group);
  freshUntilMs.set(key, Date.now() + FRESH_MS);
}

function rememberGroups(session: SlackWorkspaceSession, groups: unknown): void {
  for (const group of asRecords(groups)) {
    const handle = asString(group["handle"]) || asString(group["name"]);
    if (handle.length === 0) continue;
    const personIds = Array.isArray(group["users"]) ? group["users"].map(asString) : [];
    rememberGroup(session.accountId, asString(group["id"]), {
      handle,
      isOwn: personIds.includes(session.userId),
      name: asString(group["name"]),
      description: asString(group["description"]),
      personIds,
    });
  }
}

/** Shares one request among the messages that are read side by side. */
async function askOnce(key: string, ask: () => Promise<void>): Promise<void> {
  const pending = pendingRequests.get(key);
  if (pending !== undefined) return pending;
  const run = ask().finally(() => pendingRequests.delete(key));
  pendingRequests.set(key, run);
  return run;
}

/** Reads all groups at once. Slack does not list them for everyone, which is no problem. */
async function listUserGroups(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<void> {
  try {
    const method = "usergroups.list";
    const params = WITH_PEOPLE;
    const data = await slackPostForWorkspace({ method, session, params, workspaceTeamId, deps });
    rememberGroups(session, data["usergroups"]);
  } catch (err) {
    if (isWithoutSlackAnswer(err)) throw err;
  }
}

/**
 * Reads one group. In an organisation, the list leaves out the groups of its workspaces. One that
 * Slack refuses to tell about stays unknown, and is asked for again later.
 */
async function readUserGroup(
  session: SlackWorkspaceSession,
  groupId: string,
  deps?: SlackApiDeps,
): Promise<void> {
  const { accountId } = session;
  const groupKey = `${accountId}:${groupId}`;
  try {
    const params = { ...WITH_PEOPLE, usergroup: groupId };
    const data = await slackPostForm("subteams.info", session, params, deps);
    rememberGroups(session, data["subteams"]);
  } catch (err) {
    if (isWithoutSlackAnswer(err)) throw err;
    if (!isSlackApiError(err) || err.code !== "subteam_not_found") {
      freshUntilMs.set(groupKey, Date.now() + FRESH_MS);
      return;
    }
  }
  if (isFresh(groupKey)) return;
  rememberGroup(accountId, groupId, readSlackUserGroup(accountId, groupId) ?? UNKNOWN_GROUP);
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
  const groupKey = `${accountId}:${groupId}`;
  const listKey = `${accountId}:${workspaceTeamId ?? ""}`;
  const isPaused = Date.now() < (pausedUntilMs.get(accountId) ?? 0);
  if (isFresh(groupKey) || isPaused) return readSlackUserGroup(accountId, groupId);
  try {
    if (!isFresh(listKey)) {
      await askOnce(listKey, () => listUserGroups(session, deps, workspaceTeamId));
      freshUntilMs.set(listKey, Date.now() + FRESH_MS);
    }
    if (!isFresh(groupKey)) {
      await askOnce(groupKey, () => readUserGroup(session, groupId, deps));
    }
  } catch (err) {
    const waitMs = Math.max(FAILED_PAUSE_MS, readRetryAfterMs(err));
    pausedUntilMs.set(accountId, Date.now() + waitMs);
  }
  return readSlackUserGroup(accountId, groupId);
}
