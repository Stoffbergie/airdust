// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { ParsedChatMessage } from "../chatMessage.ts";
import {
  asRecord,
  asString,
  cacheSlackUserName,
  isSlackNamingPaused,
  isWithoutSlackAnswer,
  pauseSlackNaming,
  requestSlackUser,
  SlackApiError,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { noteSlackPictureUrl } from "./slackPictureUrls.ts";

/** Where Slack keeps a copy of the picture an app brought along, beside files of other companies. */
const APP_ICON_HOST = "s3-us-west-2.amazonaws.com";
/** Stands before what tells apart the faces one app writes under. */
const FACE_SEPARATOR = "-";

interface SenderSource {
  readonly session: SlackWorkspaceSession;
  readonly msg: Record<string, unknown>;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}

function readIconUrl(value: unknown): string {
  const icons = asRecord(value);
  return asString(icons["image_72"]) || asString(icons["image_64"]) || asString(icons["image_48"]);
}

/** Tells a picture kept by Slack, which anyone may read, from those kept by other companies. */
export function isPublicSlackPicture(url: string): boolean {
  const { protocol, host, pathname } = URL.parse(url) ?? {};
  if (protocol !== "https:") return false;
  if (host === APP_ICON_HOST) return pathname?.startsWith("/slack-files2/") === true;
  return host === "avatars.slack-edge.com" || host === "a.slack-edge.com";
}

/** Whether an id names an app and not a person. */
export function isSlackAppId(id: string): boolean {
  return id.startsWith("B");
}

/** Whether a name that posts through an app belongs to the app and not to a person. */
const isBotUser = new Map<string, boolean>();

/** Reads whether a name that posts through an app is a person, once that was asked. */
export function readIsSlackPerson(teamId: string, userId: string): boolean | undefined {
  const isBot = isBotUser.get(`${teamId}:${userId}`);
  return isBot === undefined ? undefined : !isBot;
}

/**
 * Finds out whether a name that posts through an app is a person, or nothing while Slack cannot
 * say.
 */
export async function resolveIsSlackPerson(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<boolean | undefined> {
  if (userId === session.userId) return true;
  const known = readIsSlackPerson(session.teamId, userId);
  const key = `${session.teamId}:${userId}`;
  if (known !== undefined || isSlackNamingPaused(session, key)) return known;
  try {
    const found = await requestSlackUser(session, userId, deps, workspaceTeamId);
    const isBot = asRecord(found.user)["is_bot"] === true;
    isBotUser.set(key, isBot);
    cacheSlackUserName(session.teamId, userId, found.name);
    noteSlackPictureUrl(session.teamId, userId, found.pictureUrl);
    return !isBot;
  } catch (err) {
    if (isWithoutSlackAnswer(err)) {
      pauseSlackNaming(session, err, key);
      return undefined;
    }
    isBotUser.set(key, true);
    return false;
  }
}

/**
 * Reads who wrote a message, and remembers where the picture of an app is. An app that gave the
 * message a picture of its own is told apart from the same app with another one. What a person
 * posts through an app is theirs. While Slack cannot say whether it was one, the message is shown
 * as the app's, and `mayBeFrom` tells whom to ask about.
 */
export async function readSlackSender(args: SenderSource): Promise<{
  readonly userId: string;
  readonly app: ParsedChatMessage["app"];
  readonly mayBeFrom?: string | undefined;
}> {
  const { msg, session, deps, workspaceTeamId } = args;
  const { teamId } = session;
  const userId = asString(msg["user"]);
  const botId = asString(msg["bot_id"]);
  if (botId.length === 0) return { userId: userId || "slack-bot", app: undefined };
  const hasPerson = userId.length > 0 && msg["subtype"] !== "bot_message";
  const isPerson =
    hasPerson && (await resolveIsSlackPerson(session, userId, deps, workspaceTeamId));
  if (isPerson === true) return { userId, app: undefined };
  const mayBeFrom = isPerson === undefined ? userId : undefined;
  const profile = asRecord(msg["bot_profile"]);
  const app = profile["is_workflow_bot"] === true ? "workflow" : "app";
  const messageIconUrl = readIconUrl(msg["icons"]);
  if (isPublicSlackPicture(messageIconUrl)) {
    const hash = NodeCrypto.createHash("sha256").update(messageIconUrl).digest("hex");
    const faceId = `${botId}${FACE_SEPARATOR}${hash.slice(0, 12).toUpperCase()}`;
    noteSlackPictureUrl(teamId, faceId, messageIconUrl);
    return { userId: faceId, app, mayBeFrom };
  }
  const profileIconUrl = readIconUrl(profile["icons"]);
  if (profileIconUrl.length > 0) noteSlackPictureUrl(teamId, botId, profileIconUrl);
  return { userId: userId || botId, app, mayBeFrom };
}

/** Asks Slack where the picture of an app is. That of one message is only known from the message. */
export async function requestSlackAppPictureUrl(
  session: SlackWorkspaceSession,
  appId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<string> {
  const method = "bots.info";
  if (appId.includes(FACE_SEPARATOR)) throw new SlackApiError({ method, code: "bot_not_found" });
  const params = { bot: appId };
  const { bot } = await slackPostForWorkspace({ method, session, params, workspaceTeamId, deps });
  return readIconUrl(asRecord(bot)["icons"]);
}
