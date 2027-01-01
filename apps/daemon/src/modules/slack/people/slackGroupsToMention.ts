import type { MentionGroup } from "../../chat/store/people/knownMentionGroups.ts";
import {
  asRecords,
  asString,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";

/** Lists the groups of a workspace that are in use. Slack does not tell everyone. */
export async function fetchSlackGroupsToMention(
  session: SlackWorkspaceSession,
  workspaceTeamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<MentionGroup>> {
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
}
