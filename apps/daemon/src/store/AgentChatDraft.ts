// @effect-diagnostics globalDate:off
import type { ChatSourceId, WrittenText } from "@airdust/contracts";
import { readPlainText, toPlainText } from "@airdust/shared/writtenText";

import { requireSlackLength } from "../adapters/slack/slackWritten.ts";
import { toWhatsAppWritten } from "../adapters/whatsapp/whatsappWritten.ts";
import { readDraftReaction, stageReaction } from "../outbox/agentReaction.ts";
import { rememberWhatIsAnswered } from "../outbox/answeredMeanwhile.ts";
import { readWritten } from "../outbox/writtenContent.ts";
import { type AgentText, insertAgentDraft } from "./agentDraftRow.ts";
import { type DraftReplyOutcome, findObstacle, type ReplyRequest } from "./agentReplyRequest.ts";
import { stageChatMessage } from "./ChatCalendarMutations.ts";
import { formatChatActivityTime } from "./chatTimeLabels.ts";
import type { ChatToAnswer } from "./chatToAnswer.ts";
import { type ApprovableDraftRow, buildChatDraftWritten } from "./draftReplyPayload.ts";
import { parseJsonSafe } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Describes the message a draft is about, to show it above that draft. */
export function describeAnswered({
  name,
  answered,
}: Pick<ChatToAnswer, "name" | "answered">): string {
  const { author, initials, tint, avatarUrl, text } = answered;
  const time = formatChatActivityTime(answered.createdAt, { nowMs: Date.now(), useUtc: false });
  return JSON.stringify({
    author,
    recipientsLine: `in ${name}`,
    time,
    initials,
    tint,
    avatarUrl: avatarUrl ?? undefined,
    excerpt: text,
  });
}

/** Whether a chat takes no message as long as this. */
export function isTooLong(source: ChatSourceId, { text, written }: AgentText): boolean {
  if (source !== "slack") return false;
  try {
    requireSlackLength(written ?? readPlainText(text));
    return false;
  } catch {
    return true;
  }
}

/** Gives a message the way it arrives in a chat, so that this is what the person approves. */
export function toArrivingText(source: ChatSourceId, message: AgentText): AgentText {
  if (source !== "whatsapp" || message.written === undefined) return message;
  const written = toWhatsAppWritten(message.written);
  return { text: toPlainText(written), written };
}

/** Has a reply to a chat message wait for the person, on behalf of a connection. */
export function createAgentChatDraft(
  store: StoreDb,
  request: ReplyRequest,
  chat: ChatToAnswer,
): DraftReplyOutcome {
  const { accountId, channelId, parentId, answered, name } = chat;
  if (!request.allowedIds.includes(accountId)) return { ok: false, problem: "notAllowedHere" };
  const message = toArrivingText(chat.source, request);
  if (isTooLong(chat.source, message)) return { ok: false, problem: "tooLong" };
  const link = { threadId: parentId ?? channelId, answeredItemId: answered.id, parentId };
  const obstacle = findObstacle(store, request, { accountId, channelId, ...link });
  if (obstacle !== undefined) return { ok: false, problem: obstacle };
  const subject = `Reply in ${name}`;
  const id = insertAgentDraft(store, {
    connectionId: request.connectionId,
    accountId,
    accountAddress: chat.accountAddress,
    subject,
    text: message.text,
    written: message.written,
    receiver: name,
    toJson: "[]",
    answeredJson: describeAnswered(chat),
    replyJson: JSON.stringify(link),
    chat: { id: channelId, name, source: chat.source },
  });
  return { ok: true, id, accountId, to: name, subject, channelId };
}

/**
 * Queues a draft the way a message typed in its chat is queued, with the text as it is shown. One
 * that is a reaction is queued as that.
 */
export function stageChatDraft(
  store: StoreDb,
  row: ApprovableDraftRow,
  options: {
    readonly closingWritten?: WrittenText | undefined;
    readonly isSentByAgent?: boolean | undefined;
  } = {},
) {
  const reaction = readDraftReaction(row.reply_json);
  if (reaction !== undefined) {
    return stageReaction(store, row, { reaction, isSentByAgent: options.isSentByAgent });
  }
  const { parentId, answeredItemId } = parseJsonSafe<{
    readonly parentId?: string;
    readonly answeredItemId?: string;
  }>(row.reply_json ?? "{}", {});
  const paragraphs = parseJsonSafe<Array<string>>(row.body_paragraphs_json, []);
  const closing =
    readWritten(parseJsonSafe(row.closing_written_json, undefined)) ??
    options.closingWritten ??
    readPlainText(row.closing_text);
  const { outboxId, state } = stageChatMessage(store, {
    channelId: row.channel_id ?? "",
    parentId,
    answeredItemId,
    body: [...paragraphs, row.closing_text].filter((part) => part.length > 0).join("\n\n"),
    written: buildChatDraftWritten(row.body_paragraphs_json, closing),
    draftId: row.id,
    inboxId: row.inbox_id,
    ...(options.isSentByAgent === true ? { sentByAgent: 1 as const } : {}),
  });
  if (options.isSentByAgent === true) rememberWhatIsAnswered(store, { outboxId });
  return { id: outboxId, state };
}
