import { decodeEntities } from "../../../formats/htmlText.ts";
import { replaceShortcodes, shortcodeToEmoji } from "../../emoji/emojiShortcodes.ts";
import type { PersonStatus } from "../../presence/store/peoplePresence.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "../slackApi.ts";
import { asRecord, asString, requestSlackUser } from "../slackHttp.ts";

const SHORTCODE = /^:([^\s]+):$/;

/** An emoji the workspace made has no character, so only the words of that status are left. */
function toEmoji(statusEmoji: string): string {
  const [, shortcode] = SHORTCODE.exec(statusEmoji) ?? [];
  const emoji = shortcode === undefined ? "" : shortcodeToEmoji(shortcode);
  return emoji.startsWith(":") ? "" : emoji;
}

/** Reads what someone wrote about themselves. */
export async function fetchSlackStatus(
  session: SlackWorkspaceSession,
  person: { readonly userId: string; readonly workspaceTeamId?: string | undefined },
  deps?: SlackApiDeps,
): Promise<PersonStatus> {
  const answer = await requestSlackUser(session, person.userId, deps, person.workspaceTeamId);
  const profile = asRecord(asRecord(answer["user"])["profile"]);
  const words = replaceShortcodes(decodeEntities(asString(profile["status_text"])));
  const endsAt = Number(profile["status_expiration"]);
  return {
    text: `${toEmoji(asString(profile["status_emoji"]))} ${words}`.trim(),
    untilMs: endsAt > 0 ? endsAt * 1000 : undefined,
  };
}
