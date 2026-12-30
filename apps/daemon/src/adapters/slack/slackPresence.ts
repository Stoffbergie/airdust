import type { PresenceQuestion } from "../chatDriver.ts";
import { isUnknownToSlack } from "../chatProblem.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "./slackApi.ts";
import { asString, slackPostForm } from "./slackHttp.ts";

/**
 * Asks Slack for each of these people whether they are there, until nobody wants the rest any more.
 * Slack knows active and away only. Someone it no longer knows is left out.
 */
export async function fetchSlackPresence(
  session: SlackWorkspaceSession,
  userIds: ReadonlyArray<string>,
  { isWanted, onSeen }: PresenceQuestion,
  deps?: SlackApiDeps,
): Promise<void> {
  for (const user of userIds) {
    if (!isWanted()) return;
    try {
      const params = { user: user.toUpperCase() };
      const answer = await slackPostForm("users.getPresence", session, params, deps);
      onSeen(user, { presence: asString(answer["presence"]) === "active" ? "online" : "idle" });
    } catch (err) {
      if (!isUnknownToSlack(err)) throw err;
    }
  }
}
