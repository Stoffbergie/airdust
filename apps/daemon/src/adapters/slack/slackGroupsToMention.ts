import type { MentionGroup } from "../../store/mentionGroups.ts";
import {
  asRecords,
  asString,
  isWithoutSlackAnswer,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

async function listGroupsOf(
  session: SlackWorkspaceSession,
  workspaceTeamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<MentionGroup>> {
  try {
    const params = { include_users: "false", include_disabled: "false" };
    const method = "usergroups.list";
    const data = await slackPostForWorkspace({ method, session, params, workspaceTeamId, deps });
    return asRecords(data["usergroups"])
      .map((group) => ({
        id: asString(group["id"]),
        handle: asString(group["handle"]),
        teamId: asString(group["team_id"]) || (workspaceTeamId ?? session.teamId),
      }))
      .filter(({ id, handle }) => id !== "" && handle !== "");
  } catch (err) {
    if (isWithoutSlackAnswer(err)) throw err;
    return [];
  }
}

/** Lists the groups of these workspaces that are in use. Slack does not tell everyone. */
export async function fetchSlackGroupsToMention(
  session: SlackWorkspaceSession,
  workspaceTeamIds: ReadonlyArray<string>,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<MentionGroup>> {
  const byId = new Map<string, MentionGroup>();
  const workspaces = workspaceTeamIds.length > 0 ? workspaceTeamIds : [undefined];
  for (const workspace of workspaces) {
    for (const group of await listGroupsOf(session, workspace, deps)) byId.set(group.id, group);
  }
  return [...byId.values()];
}
