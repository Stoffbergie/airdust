// @effect-diagnostics globalDate:off
import type { WrittenText } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writing/writtenText";

import { parseJsonSafe } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { findChatAppOf } from "../../../appModules.ts";
import type { ChatToAnswer } from "../../../chat/store/list/chatToAnswer.ts";
import { validateChatFiles } from "../../../chat/store/messages/chatSendChecks.ts";
import { formatChatActivityTime } from "../../../chat/store/messages/chatTimeLabels.ts";
import { rememberWhatIsAnswered } from "../../../outbox/answeredMeanwhile.ts";
import { readDraftReaction, stageReaction } from "../../../outbox/chat/agentReaction.ts";
import { requireChatLength } from "../../../outbox/chat/chatLength.ts";
import { parseOutgoingFiles } from "../../../outbox/outgoingFiles.ts";
import { stageChatMessage } from "../../../outbox/store/ChatCalendarMutations.ts";
import { readWritten } from "../../../outbox/writtenContent.ts";
import {
  type ApprovableDraftRow,
  buildChatDraftWritten,
} from "../../../writing/store/draftReplyPayload.ts";
import { type AgentText, insertAgentDraft } from "./agentDraftRow.ts";
import { nameMentions } from "./agentMentions.ts";
import { type DraftReplyOutcome, findObstacle, type ReplyRequest } from "./agentReplyRequest.ts";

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
export function isTooLong(accountId: string, { text, written }: AgentText): boolean {
  try {
    requireChatLength(accountId, { body: text, written: written ?? readPlainText(text) });
    return false;
  } catch {
    return true;
  }
}

/** What a draft needs to go out as an answer. */
interface ChatDraftLink {
  readonly threadId: string;
  readonly answeredItemId: string;
  readonly parentId?: string | undefined;
  /** Whether it quotes that message, in a chat where a plain answer is a message like any other. */
  readonly isQuoted?: true | undefined;
  /** The thread an answer with a quote goes out in, while its draft stands in the chat itself. */
  readonly quotedRootId?: string | undefined;
}

/**
 * Finds where an answer goes: under a message in a channel, and in the chat itself elsewhere. There
 * it only quotes the message when that is asked for. Nothing when it cannot be quoted.
 */
function linkAnswer(
  { accountId, source, channelId, parentId, rootId, answered }: ChatToAnswer,
  isQuoted = false,
): ChatDraftLink | undefined {
  const answeredItemId = answered.id;
  if (!isQuoted) return { threadId: parentId ?? channelId, answeredItemId, parentId };
  const canQuote = parentId === undefined && findChatAppOf(accountId)?.canQuoteForAgent?.();
  if (canQuote !== true || rootId === undefined) return undefined;
  const quotedRootId = source === "whatsapp" ? undefined : rootId;
  return { threadId: channelId, answeredItemId, isQuoted, quotedRootId };
}

/** Has a reply to a chat message wait for the person, on behalf of a connection. */
export function createAgentChatDraft(
  store: StoreDb,
  request: ReplyRequest,
  chat: ChatToAnswer,
): DraftReplyOutcome {
  const { accountId, channelId, name } = chat;
  if (!request.allowedIds.includes(accountId)) return { ok: false, problem: "notAllowedHere" };
  const { text, written } = nameMentions(store, channelId, request);
  if (isTooLong(accountId, { text, written })) return { ok: false, problem: "tooLong" };
  validateChatFiles(request.files ?? []);
  const link = linkAnswer(chat, request.isQuoted);
  if (link === undefined) return { ok: false, problem: "cannotQuote" };
  const obstacle = findObstacle(store, request, { accountId, channelId, ...link });
  if (obstacle !== undefined) return { ok: false, problem: obstacle };
  const subject = `Reply in ${name}`;
  const showsAnswered = link.parentId !== undefined || link.isQuoted === true;
  const id = insertAgentDraft(store, {
    connectionId: request.connectionId,
    session: request.session,
    accountId,
    accountAddress: chat.accountAddress,
    subject,
    text,
    written,
    files: request.files,
    isHeld: request.isHeld,
    receiver: name,
    toJson: "[]",
    answeredJson: showsAnswered ? describeAnswered(chat) : undefined,
    replyJson: JSON.stringify(link),
    chat: { id: channelId, name, source: chat.source },
  });
  return { ok: true, id, accountId, to: name, subject, channelId, text };
}

/**
 * Queues a draft the way a message typed in its chat is queued, with the text as it is shown. One
 * that is a reaction is queued as that. Files without words cannot quote anything, so those go in
 * the chat itself.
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
  const link = parseJsonSafe<Partial<ChatDraftLink>>(row.reply_json ?? "{}", {});
  const { answeredItemId } = link;
  const paragraphs = parseJsonSafe<Array<string>>(row.body_paragraphs_json, []);
  const closing =
    readWritten(parseJsonSafe(row.closing_written_json, undefined)) ??
    options.closingWritten ??
    readPlainText(row.closing_text);
  const body = [...paragraphs, row.closing_text].filter((part) => part.length > 0).join("\n\n");
  const hasQuote = link.isQuoted === true && body.trim() !== "";
  const { outboxId, state } = stageChatMessage(store, {
    channelId: row.channel_id ?? "",
    parentId: hasQuote ? link.quotedRootId : link.parentId,
    answersId: hasQuote ? answeredItemId : undefined,
    answeredItemId,
    body,
    written: buildChatDraftWritten(row.body_paragraphs_json, closing),
    attachments: parseOutgoingFiles(parseJsonSafe(row.attachments_json, [])),
    draftId: row.id,
    inboxId: row.inbox_id,
    ...(options.isSentByAgent === true ? { sentByAgent: 1 as const } : {}),
  });
  if (options.isSentByAgent === true) rememberWhatIsAnswered(store, { outboxId });
  return { id: outboxId, state };
}
