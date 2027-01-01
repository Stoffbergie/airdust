import type { PresenceQuestion } from "../../chat/sync/chatDriver.ts";
import { isPersonUnknown } from "../../chat/sync/chatProblem.ts";
import type { SeenPerson } from "../../presence/store/peoplePresence.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "../slackApi.ts";
import { asString, slackPostForm } from "../slackHttp.ts";
import { findOpenSlackLine } from "./slackOwnPresence.ts";

function readPresence(presence: string): SeenPerson["presence"] {
  return presence === "active" ? "online" : "idle";
}

/**
 * Asks Slack for each of these people whether they are there, until nobody wants the rest any more.
 * Slack knows active and away only. Someone it no longer knows is left out. Nobody is asked about
 * whom the open connection tells already.
 */
export async function fetchSlackPresence(
  session: SlackWorkspaceSession,
  userIds: ReadonlyArray<string>,
  { isWanted, onSeen }: PresenceQuestion,
  deps?: SlackApiDeps,
): Promise<void> {
  const line = findOpenSlackLine(session);
  line?.followPeople(userIds.map((user) => user.toUpperCase()));
  for (const user of userIds) {
    if (!isWanted()) return;
    const told = line?.isOpen() === true ? line.readPresence(user.toUpperCase()) : undefined;
    if (told !== undefined) {
      onSeen(user, { presence: readPresence(told) });
      continue;
    }
    try {
      const params = { user: user.toUpperCase() };
      const answer = await slackPostForm("users.getPresence", session, params, deps);
      onSeen(user, { presence: readPresence(asString(answer["presence"])) });
    } catch (err) {
      if (!isPersonUnknown(err)) throw err;
    }
  }
}
