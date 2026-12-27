// @effect-diagnostics globalDate:off
import type { ChatReactionView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { type ChatBodyOptions, chatBodyToText } from "../chatBody.ts";
import { type ParsedChatMessage, UNNAMED_PERSON } from "../chatMessage.ts";
import { readSlackSender } from "./slackAppSender.ts";
import { slackShortcodeToEmoji } from "./slackEmoji.ts";
import { readSlackFiles, readSlackLinks } from "./slackFiles.ts";
import {
  asRecord,
  asString,
  readSlackChannelName,
  resolveSlackUserName,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { parseSlackMarkup, type SlackNames } from "./slackMarkup.ts";
import { parseSlackRichText } from "./slackRichText.ts";
import { readSlackUserGroup } from "./slackUserGroupCache.ts";
import { isSlackUserGroupId, resolveSlackUserGroup } from "./slackUserGroups.ts";

/** What a message is read from, kept to read it again for as long as a name in it is missing. */
export interface SlackBodySource {
  readonly text: string;
  readonly richText?: unknown;
  /** Who may have posted it through an app, while Slack cannot say whether that is a person. */
  readonly mayBeFrom?: string | undefined;
}

const HOUSEKEEPING_SUBTYPES = new Set([
  "bot_add",
  "bot_remove",
  "channel_archive",
  "channel_convert_to_private",
  "channel_join",
  "channel_leave",
  "channel_name",
  "channel_posting_permissions",
  "channel_purpose",
  "channel_topic",
  "channel_unarchive",
  "group_archive",
  "group_join",
  "group_leave",
  "group_name",
  "group_purpose",
  "group_topic",
  "group_unarchive",
  "pinned_item",
  "reminder_add",
  "unpinned_item",
]);

function asRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function readAttachmentText(attachment: Record<string, unknown>): string {
  const title = asString(attachment["title"]);
  const text = asString(attachment["text"]);
  const lines = [asString(attachment["pretext"]), title, text].filter((line) => line.length > 0);
  return lines.length > 0 ? lines.join("\n") : asString(attachment["fallback"]);
}

function readBlockKitText(block: Record<string, unknown>): string {
  const parts = [block["text"], ...asRecords(block["fields"]), ...asRecords(block["elements"])];
  return parts
    .map((part) => asString(asRecord(part)["text"]))
    .filter((text) => text.length > 0)
    .join("\n");
}

function readMessageText(msg: Record<string, unknown>): string {
  const text = asString(msg["text"]);
  if (text.length > 0) return text;
  const lines = [
    ...asRecords(msg["blocks"]).map(readBlockKitText),
    ...asRecords(msg["attachments"]).map(readAttachmentText),
  ];
  return lines.filter((line) => line.length > 0).join("\n");
}

/** The people and groups a message names, which in code is only text. */
export function listSlackMentioned(source: SlackBodySource): ReadonlyArray<string> {
  const ids = new Set<string>();
  const userName = (id: string) => {
    ids.add(id);
    return id;
  };
  const userGroup = (id: string) => {
    ids.add(id);
    return undefined;
  };
  readSlackBody(source, { userName, userGroup, channelName: () => "" });
  return [...ids];
}

/** Whether a message names someone, or a group they are in. */
export function isSlackMentionOf(
  source: SlackBodySource,
  { accountId, userId }: Pick<SlackWorkspaceSession, "accountId" | "userId">,
): boolean {
  return (
    source.text.includes(`<@${userId}>`) ||
    listSlackMentioned(source).some(
      (id) => id === userId || readSlackUserGroup(accountId, id)?.isOwn === true,
    )
  );
}

/** Finds and remembers what a person or group is called. Returns nothing while Slack cannot say. */
export async function resolveSlackMentionName(
  session: SlackWorkspaceSession,
  id: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<string | undefined> {
  if (!isSlackUserGroupId(id)) return resolveSlackUserName(session, id, deps, workspaceTeamId);
  const group = await resolveSlackUserGroup(session, id, deps, workspaceTeamId);
  return group?.handle;
}

async function resolveMentionNames(
  source: SlackBodySource,
  args: {
    readonly session: SlackWorkspaceSession;
    readonly workspaceTeamId?: string | undefined;
    readonly deps?: SlackApiDeps | undefined;
  },
): Promise<ReadonlyMap<string, string | undefined>> {
  const names = new Map<string, string | undefined>();
  for (const id of listSlackMentioned(source)) {
    const name = await resolveSlackMentionName(args.session, id, args.deps, args.workspaceTeamId);
    names.set(id, name);
  }
  return names;
}

/** Reads what a message says, from its formatting when Slack keeps that beside the text. */
export function readSlackBody(
  { text, richText }: SlackBodySource,
  names: SlackNames,
  options?: ChatBodyOptions,
) {
  return parseSlackRichText(richText, names, options) ?? parseSlackMarkup(text, names, options);
}

function readReactions(
  msg: Record<string, unknown>,
  selfUserId: string,
): ReadonlyArray<ChatReactionView> {
  return asRecords(msg["reactions"]).map((reaction) => {
    const users = Array.isArray(reaction["users"]) ? reaction["users"] : [];
    return {
      emoji: slackShortcodeToEmoji(asString(reaction["name"])),
      key: asString(reaction["name"]),
      count: Number(reaction["count"] ?? users.length) || users.length,
      meReacted: users.includes(selfUserId),
    };
  });
}

async function resolveSenderName(args: {
  readonly session: SlackWorkspaceSession;
  readonly msg: Record<string, unknown>;
  readonly app: ParsedChatMessage["app"];
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<string | undefined> {
  const { msg } = args;
  const botName = asString(msg["username"]) || asString(asRecord(msg["bot_profile"])["name"]);
  const userId = asString(msg["user"]);
  const isPerson = args.app === undefined && userId.length > 0;
  if (botName.length > 0 && !isPerson) return botName;
  if (userId.length === 0) return "Slack app";
  return resolveSlackUserName(args.session, userId, args.deps, args.workspaceTeamId);
}

async function resolveNames(
  args: Parameters<typeof resolveSenderName>[0] & { readonly source: SlackBodySource },
) {
  const senderName = await resolveSenderName(args);
  const userNames = await resolveMentionNames(args.source, args);
  const isUnsettled = args.source.mayBeFrom !== undefined;
  const isUnnamed = isUnsettled || [senderName, ...userNames.values()].includes(undefined);
  return {
    senderName: senderName ?? UNNAMED_PERSON,
    userName: (id: string) => userNames.get(id) ?? UNNAMED_PERSON,
    unnamedSource: isUnnamed ? args.source : undefined,
  };
}

function readParentTs(msg: Record<string, unknown>, ts: string): string | undefined {
  const threadTs = asString(msg["thread_ts"]);
  return threadTs.length > 0 && threadTs !== ts ? threadTs : undefined;
}

function readIsAlsoInChannel(msg: Record<string, unknown>): true | undefined {
  return msg["subtype"] === "thread_broadcast" ? true : undefined;
}

function readClientMessageId(msg: Record<string, unknown>): string | undefined {
  return asString(msg["client_msg_id"]) || undefined;
}

/** Reads the time a Slack `ts` names, in milliseconds. */
export function slackTsToMs(ts: string): number {
  return Math.floor(Number(ts) * 1000);
}

/** Names a moment the way Slack does. */
export function toSlackTs(ms: number): string {
  return (ms / 1000).toFixed(6);
}

/** Parses one Slack message, or returns nothing for joins, topic changes and empty rows. */
export async function parseSlackMessage(args: {
  readonly session: SlackWorkspaceSession;
  readonly raw: unknown;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
  readonly body?: ChatBodyOptions | undefined;
}): Promise<ParsedChatMessage | undefined> {
  const msg = asRecord(args.raw);
  const ts = asString(msg["ts"]);
  const createdAtMs = slackTsToMs(ts);
  if (!(createdAtMs > 0) || HOUSEKEEPING_SUBTYPES.has(asString(msg["subtype"]))) return undefined;
  const text = readMessageText(msg);
  const files = readSlackFiles(msg);
  if (text.length === 0 && files.length === 0) return undefined;
  const { userId, app, mayBeFrom, pictureUrl } = await readSlackSender({ ...args, msg });
  const source: SlackBodySource = { text, richText: msg["blocks"], mayBeFrom };
  const { senderName, userName, unnamedSource } = await resolveNames({
    ...args,
    msg,
    app,
    source,
  });
  const names: SlackNames = {
    userName,
    channelName: (id) => readSlackChannelName(args.session.teamId, id),
    userGroup: (id) => readSlackUserGroup(args.session.accountId, id),
  };
  const blocks = readSlackBody(source, names, args.body);
  const visual = buildSenderVisual(senderName);
  return {
    externalId: ts,
    clientMessageId: readClientMessageId(msg),
    parentExternalId: readParentTs(msg, ts),
    isAlsoInChannel: readIsAlsoInChannel(msg),
    senderSubjectId: userId,
    senderPictureUrl: pictureUrl,
    app,
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs,
    editedAtMs: slackTsToMs(asString(asRecord(msg["edited"])["ts"])) || undefined,
    bodyText: chatBodyToText(blocks),
    blocks,
    isMention: isSlackMentionOf(source, args.session),
    replyCount: Number(msg["reply_count"] ?? 0) || 0,
    latestReplyMs: slackTsToMs(asString(msg["latest_reply"])) || undefined,
    reactions: readReactions(msg, args.session.userId),
    files,
    links: readSlackLinks(msg),
    unnamedSource,
  };
}
