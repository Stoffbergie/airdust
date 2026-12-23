// @effect-diagnostics globalDate:off
import type { ChatReactionView } from "@airdust/contracts";

import { chatBodyToText } from "../chatBody.ts";
import { type ParsedChatFile, type ParsedChatMessage, UNNAMED_PERSON } from "../chatMessage.ts";
import { buildSenderVisual } from "../teams/teamsParser.ts";
import { slackShortcodeToEmoji } from "./slackEmoji.ts";
import {
  asRecord,
  asString,
  readSlackChannelName,
  resolveSlackUserName,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { listSlackMentionIds, parseSlackMarkup } from "./slackMarkup.ts";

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
const EVERYONE_MENTION = /<!(?:here|channel|everyone)(?:\|[^>]*)?>/;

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

async function resolveMentionNames(
  text: string,
  args: {
    readonly session: SlackWorkspaceSession;
    readonly workspaceTeamId?: string | undefined;
    readonly deps?: SlackApiDeps | undefined;
  },
): Promise<ReadonlyMap<string, string | undefined>> {
  const names = new Map<string, string | undefined>();
  for (const userId of listSlackMentionIds(text)) {
    const name = await resolveSlackUserName(args.session, userId, args.deps, args.workspaceTeamId);
    names.set(userId, name);
  }
  return names;
}

function readFiles(msg: Record<string, unknown>): ReadonlyArray<ParsedChatFile> {
  return asRecords(msg["files"])
    .filter((file) => asString(file["id"]).length > 0 && asString(file["mode"]) !== "tombstone")
    .map((file) => ({
      externalId: asString(file["id"]),
      name: asString(file["name"]) || asString(file["title"]) || "File",
      mimeType: asString(file["mimetype"]) || "application/octet-stream",
      sizeBytes: Number(file["size"] ?? 0) || 0,
    }));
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
  readonly userId: string;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<string | undefined> {
  const { msg } = args;
  const botName = asString(msg["username"]) || asString(asRecord(msg["bot_profile"])["name"]);
  if (botName.length > 0) return botName;
  if (asString(msg["user"]).length === 0) return "Slack app";
  return resolveSlackUserName(args.session, args.userId, args.deps, args.workspaceTeamId);
}

async function resolveNames(args: Parameters<typeof resolveSenderName>[0] & { text: string }) {
  const senderName = await resolveSenderName(args);
  const userNames = await resolveMentionNames(args.text, args);
  return {
    senderName: senderName ?? UNNAMED_PERSON,
    userName: (id: string) => userNames.get(id) ?? UNNAMED_PERSON,
    unnamedMarkup: [senderName, ...userNames.values()].includes(undefined) ? args.text : undefined,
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

/** Parses one Slack message, or returns nothing for joins, topic changes and empty rows. */
export async function parseSlackMessage(args: {
  readonly session: SlackWorkspaceSession;
  readonly raw: unknown;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ParsedChatMessage | undefined> {
  const msg = asRecord(args.raw);
  const ts = asString(msg["ts"]);
  const createdAtMs = slackTsToMs(ts);
  if (!(createdAtMs > 0) || HOUSEKEEPING_SUBTYPES.has(asString(msg["subtype"]))) return undefined;
  const text = readMessageText(msg);
  const files = readFiles(msg);
  if (text.length === 0 && files.length === 0) return undefined;
  const userId = asString(msg["user"]) || asString(msg["bot_id"]) || "slack-bot";
  const { senderName, userName, unnamedMarkup } = await resolveNames({
    ...args,
    msg,
    userId,
    text,
  });
  const blocks = parseSlackMarkup(text, {
    userName,
    channelName: (id) => readSlackChannelName(args.session.teamId, id),
  });
  const visual = buildSenderVisual(senderName);
  return {
    externalId: ts,
    clientMessageId: readClientMessageId(msg),
    parentExternalId: readParentTs(msg, ts),
    isAlsoInChannel: readIsAlsoInChannel(msg),
    senderSubjectId: userId,
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs,
    editedAtMs: slackTsToMs(asString(asRecord(msg["edited"])["ts"])) || undefined,
    bodyText: chatBodyToText(blocks),
    blocks,
    isMention: text.includes(`<@${args.session.userId}>`) || EVERYONE_MENTION.test(text),
    replyCount: Number(msg["reply_count"] ?? 0) || 0,
    latestReplyMs: slackTsToMs(asString(msg["latest_reply"])) || undefined,
    reactions: readReactions(msg, args.session.userId),
    files,
    unnamedMarkup,
  };
}
