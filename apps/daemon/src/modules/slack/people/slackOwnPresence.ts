import type { OwnPresenceApp } from "../../appModule.ts";
import { addChatLine, noteChatLineNews } from "../../chat/sync/chatLines.ts";
import { noteChatProblem } from "../../chat/sync/chatReach.ts";
import { emojiToShortcode } from "../../emoji/emojiShortcodes.ts";
import type { OwnIdentity, StatusLine } from "../../presence/store/ownPresenceState.ts";
import type { PersonPresence } from "../../presence/store/peoplePresence.ts";
import { decodeEntities } from "../messages/slackMarkup.ts";
import { getUnlockedSlackSession } from "../signIn/slackSessionReader.ts";
import {
  asRecord,
  asString,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import { SlackLine } from "../slackLine.ts";

const MAX_STATUS_LENGTH = 100;
/** What is left of an emoji that was cut in two. */
const HALF_CHARACTER = /[\uD800-\uDBFF]$/;

/** By account, the open connection. */
const lines = new Map<string, SlackLine>();
/** Accounts that are not Away by hand since their connection opened. */
const awayTakenBack = new Set<string>();

function findSession(accountId: string): SlackWorkspaceSession {
  const session = getUnlockedSlackSession(accountId);
  if (session === undefined) throw new Error("This Slack workspace is not signed in");
  return session;
}

/** Finds the connection that is open for a sign-in. */
export function findOpenSlackLine({ xoxcToken }: SlackWorkspaceSession): SlackLine | undefined {
  return [...lines.values()].find((line) => line.token === xoxcToken && line.isOpen());
}

/** Someone who once chose Away in Slack stays away until that is taken back, so it is tried again. */
async function takeBackAway(session: SlackWorkspaceSession): Promise<void> {
  const seen = await slackPostForm("users.getPresence", session, { user: session.userId });
  if (seen["manual_away"] !== true) return;
  await slackPostForm("users.setPresence", session, { presence: "auto" });
}

function hangUp(accountId: string): void {
  lines.get(accountId)?.close();
  lines.delete(accountId);
  awayTakenBack.delete(accountId);
}

async function tellOnline(accountId: string): Promise<void> {
  const session = findSession(accountId);
  let line = lines.get(accountId);
  if (line?.isOpen() !== true || line.token !== session.xoxcToken) {
    hangUp(accountId);
    const opened = await SlackLine.open(session, (news) => noteChatLineNews(accountId, news));
    line = opened;
    lines.set(accountId, opened);
    addChatLine(accountId, () => opened.isOpen());
  }
  line.tellActive();
  if (awayTakenBack.has(accountId)) return;
  try {
    await takeBackAway(session);
    awayTakenBack.add(accountId);
  } catch (err) {
    noteChatProblem(accountId, err);
  }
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
  const shortcode = emojiToShortcode(line.emoji);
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

/** Whether the away message in Slack is one the owner wrote there after it came from here. */
function isOwnersReply(
  profile: Record<string, unknown>,
  toldLines: ReadonlyArray<StatusLine>,
): boolean {
  const reply = decodeEntities(asString(profile["ooo_message"]));
  return reply !== "" && !toldLines.some((told) => told.reply === reply);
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
  const endsReply = hadReply && line?.reply === undefined;
  const mayBeOwners = line === undefined || line.isMeeting === true;
  const profile = mayBeOwners || endsReply ? await readProfile(session) : {};
  const changesReply =
    line?.reply !== undefined || (endsReply && !isOwnersReply(profile, toldLines));
  const replyChange = changesReply ? { ooo_message: line?.reply ?? "" } : {};
  if (mayBeOwners && isOwnersStatus(profile, toldLines)) {
    if (changesReply) await changeProfile(session, replyChange);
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
