import type { PresenceQuestion } from "../chatDriver.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "./slackApi.ts";
import { asString, slackPostForm } from "./slackHttp.ts";

/**
 * Asks Slack for each of these people whether they are there, until nobody wants the rest any more.
 * Slack knows active and away only.
 */
export async function fetchSlackPresence(
  session: SlackWorkspaceSession,
  userIds: ReadonlyArray<string>,
  { isWanted, onSeen }: PresenceQuestion,
  deps?: SlackApiDeps,
): Promise<void> {
  for (const user of userIds) {
    if (!isWanted()) return;
    const answer = await slackPostForm("users.getPresence", session, { user }, deps);
    onSeen(user, asString(answer["presence"]) === "active" ? "online" : "idle");
  }
}
