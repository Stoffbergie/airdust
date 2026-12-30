import type { OwnIdentity, StatusLine } from "../../store/ownPresenceState.ts";
import type { PersonPresence } from "../../store/peoplePresence.ts";
import type { OwnPresenceApp } from "../ownPresenceApps.ts";
import { slackEmojiToShortcode } from "./slackEmoji.ts";
import {
  asRecord,
  asString,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { SlackLine } from "./slackLine.ts";
import { decodeEntities } from "./slackMarkup.ts";
import { getUnlockedSlackSession } from "./slackSessionReader.ts";

const MAX_STATUS_LENGTH = 100;
/** What is left of an emoji that was cut in two. */
const HALF_CHARACTER = /[\uD800-\uDBFF]$/;

/** By account, the open connection. */
const lines = new Map<string, SlackLine>();

function findSession(accountId: string): SlackWorkspaceSession {
  const session = getUnlockedSlackSession(accountId);
  if (session === undefined) throw new Error("This Slack workspace is not signed in");
  return session;
}

/** Someone who once chose Away in Slack stays away until that is taken back. */
async function takeBackAway(session: SlackWorkspaceSession): Promise<void> {
  const seen = await slackPostForm("users.getPresence", session, { user: session.userId });
  if (seen["manual_away"] !== true) return;
  await slackPostForm("users.setPresence", session, { presence: "auto" });
}

function hangUp(accountId: string): void {
  lines.get(accountId)?.close();
  lines.delete(accountId);
}

async function tellOnline(accountId: string): Promise<void> {
  const session = findSession(accountId);
  const known = lines.get(accountId);
  if (known?.isOpen() === true && known.token === session.xoxcToken) {
    known.tellActive();
    return;
  }
  hangUp(accountId);
  await takeBackAway(session);
  const line = await SlackLine.open(session);
  lines.set(accountId, line);
  line.tellActive();
}

async function readProfile(session: SlackWorkspaceSession): Promise<Record<string, unknown>> {
  const answer = await slackPostForWorkspace({
    method: "users.profile.get",
    session,
    params: { user: session.userId },
  });
  return asRecord(answer["profile"]);
}

async function changeProfile(
  session: SlackWorkspaceSession,
  profile: Readonly<Record<string, string | number>>,
): Promise<void> {
  await slackPostForWorkspace({
    method: "users.profile.set",
    session,
    params: { profile: JSON.stringify(profile) },
  });
}

function writeStatus(line: StatusLine | undefined) {
  if (line === undefined) {
    return { status_text: "", status_emoji: "", status_expiration: 0 };
  }
  const shortcode = slackEmojiToShortcode(line.emoji);
  const text = shortcode === undefined ? `${line.emoji} ${line.text}` : line.text;
  return {
    status_text: text.slice(0, MAX_STATUS_LENGTH).replace(HALF_CHARACTER, ""),
    status_emoji: shortcode === undefined ? ":speech_balloon:" : `:${shortcode}:`,
    status_expiration: line.untilMs === undefined ? 0 : Math.ceil(line.untilMs / 1000),
  };
}

/** Whether the status in Slack is something the owner set there, and not one of these. */
function isOwnersStatus(
  profile: Record<string, unknown>,
  toldLines: ReadonlyArray<StatusLine>,
): boolean {
  const text = decodeEntities(asString(profile["status_text"]));
  if (text === "" && asString(profile["status_emoji"]) === "") return false;
  const shown: Record<string, unknown> = { ...profile, status_text: text };
  return !toldLines
    .map(writeStatus)
    .some((told) => Object.entries(told).every(([field, value]) => shown[field] === value));
}

/**
 * Shows a status in Slack, or takes away the one from before, and says whether that is what others
 * see now. What the owner set in Slack itself only gives way to what they choose here, and not to a
 * meeting. Their away message stays unless it came from here.
 */
async function setStatus(
  accountId: string,
  line: StatusLine | undefined,
  toldLines: ReadonlyArray<StatusLine>,
): Promise<boolean> {
  const session = findSession(accountId);
  const hadReply = toldLines.some(({ reply }) => reply !== undefined);
  const replyChange =
    hadReply || line?.reply !== undefined ? { ooo_message: line?.reply ?? "" } : {};
  const mayBeOwners = line === undefined || line.isMeeting === true;
  if (mayBeOwners && isOwnersStatus(await readProfile(session), toldLines)) {
    if (hadReply) await changeProfile(session, replyChange);
    return line === undefined;
  }
  await changeProfile(session, { ...writeStatus(line), ...replyChange });
  return true;
}

async function readShown(accountId: string): Promise<PersonPresence> {
  const session = findSession(accountId);
  const seen = await slackPostForm("users.getPresence", session, { user: session.userId });
  return asString(seen["presence"]) === "active" ? "online" : "offline";
}

async function readIdentity(accountId: string): Promise<OwnIdentity> {
  const session = findSession(accountId);
  const address = asString((await readProfile(session))["email"]).toLowerCase();
  return address === "" ? { name: session.teamName } : { name: session.teamName, address };
}

/** The owner in Slack: active or not, with a status that also tells of meetings and time away. */
export const SLACK_OWN_PRESENCE: OwnPresenceApp = {
  isSignedIn: (accountId) => getUnlockedSlackSession(accountId) !== undefined,
  tellOnline,
  hangUp,
  setStatus,
  readShown,
  readIdentity,
};
