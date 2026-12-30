import type { AvatarTint, SearchResultView, SourceKind } from "@airdust/contracts";

import type { MailEnvelopeRecord } from "../adapters/mail/envelopeReader.ts";
import { shownFolderMessageId } from "../adapters/mail/mailIdentity.ts";
import { inGeneration, readCurrentGeneration } from "../adapters/mail/mailIndexGeneration.ts";
import { makeThreadAndInboxIds, personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { findSenderAvatarUrl } from "./chatAvatars.ts";
import { readFirstName } from "./ChatListQuery.ts";
import { readOwnPictureUrl } from "./personPictures.ts";
import { resolveSearchTargetId } from "./SearchEntityQueries.ts";
import { findItemRows, findRowsNamedOnly, type FoundItemRow } from "./SearchItemQuery.ts";
import { findUnstoredMail } from "./SearchMailQuery.ts";
import {
  type AnswerContext,
  findShownCopy,
  isNamedPerson,
  type RankedResult,
  rankResult,
} from "./searchRanking.ts";

const MAX_NOTE_LENGTH = 200;
const KIND_OF_SOURCE: Record<string, SearchResultView["kind"]> = {
  mail: "mail",
  teams: "chat",
  slack: "chat",
  whatsapp: "chat",
  notes: "note",
  reminders: "reminder",
};

function describeWriter(ctx: AnswerContext, name: string, email: string): string {
  if (ctx.ownAddresses.has(email.toLowerCase())) return "You";
  return isNamedPerson(ctx, name) ? "" : readFirstName(name);
}

function describeItem(ctx: AnswerContext, row: FoundItemRow): string {
  if (row.source === "mail") return describeWriter(ctx, row.sender_name, row.sender_email);
  return row.snippet;
}

/** Whose face a mail shows: a picture, or else the icon of its domain unless the person wrote it. */
function readMailFace(ctx: AnswerContext, email: string, avatarUrl?: string) {
  if (!ctx.ownAddresses.has(email.toLowerCase())) return { email: email || undefined, avatarUrl };
  return { email: undefined, avatarUrl: avatarUrl ?? readOwnPictureUrl(ctx.db, email) };
}

/** What only some kinds of results have: a chat to open, or somewhere else to find the target. */
function readPlace(ctx: AnswerContext, row: FoundItemRow, kind: SearchResultView["kind"]) {
  if (kind === "note" || kind === "reminder") return { targetId: row.thread_id };
  const place = {
    targetId: resolveSearchTargetId({ ...row, item_id: row.id }),
    avatarUrl: findSenderAvatarUrl(ctx.findPicture, row),
  };
  if (kind !== "chat") return { ...place, ...readMailFace(ctx, row.sender_email, place.avatarUrl) };
  return {
    ...place,
    writer: row.is_self === 1 ? "You" : readFirstName(row.sender_name),
    shownChatId: findShownCopy(ctx, row.container_id ?? ""),
    isInChannel: row.chat_kind === "channel",
    chatId: row.container_id ?? undefined,
    threadParentId: row.parent_item_id ?? undefined,
  };
}

/** Tells which messages only a name found. A search for a time or a kind asks for them all. */
function pickFoundByName(
  ctx: AnswerContext,
  account: AnswerContext["accounts"][number],
  rows: ReadonlyArray<FoundItemRow>,
): ReadonlySet<number> {
  const { reading, terms, asTypedScore } = ctx;
  const asksForAll =
    reading.when !== undefined || reading.kind !== undefined || asTypedScore !== undefined;
  const isChat = KIND_OF_SOURCE[account.source] === "chat";
  if (!isChat || asksForAll || terms.length === 0 || rows.length === 0) return new Set();
  return findRowsNamedOnly(ctx, account, rows);
}

/** Mail shows once for each conversation, at the message that matches best. */
function toItemResult(
  ctx: AnswerContext,
  row: FoundItemRow,
  rankIndex: number,
  isFoundByName: boolean,
): RankedResult {
  const kind = KIND_OF_SOURCE[row.source] ?? "mail";
  const title = kind === "chat" ? row.chat_name : row.subject;
  const result: SearchResultView = {
    id: row.id,
    kind,
    source: row.source as SourceKind,
    accountId: row.account_id,
    title: title || row.snippet.slice(0, 60),
    note: describeItem(ctx, row).slice(0, MAX_NOTE_LENGTH),
    atMs: row.created_at,
    ...(kind === "reminder" && row.reminder_is_all_day === 1 && { isAllDay: true }),
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    email: row.sender_email || undefined,
    ...readPlace(ctx, row, kind),
  };
  return rankResult(ctx, result, {
    key: kind === "mail" ? row.thread_id : row.id,
    sender: row.sender_name,
    rankIndex,
    bm25: row.score,
    isFoundByName,
  });
}

function toUnstoredResult(
  ctx: AnswerContext,
  env: MailEnvelopeRecord,
  generation: number,
  rankIndex: number,
): RankedResult {
  const id = shownFolderMessageId(env);
  const { initials, tint } = personMeta(env.senderEmail, env.senderName, false);
  const result: SearchResultView = {
    id,
    kind: "mail",
    source: "mail",
    accountId: env.accountId,
    title: (env.subject || env.summary.slice(0, 60)).slice(0, MAX_NOTE_LENGTH),
    note: describeWriter(ctx, env.senderName, env.senderEmail).slice(0, MAX_NOTE_LENGTH),
    atMs: env.dateReceivedMs,
    initials,
    tint: tint as AvatarTint,
    ...readMailFace(ctx, env.senderEmail),
    targetId: id,
  };
  const key = makeThreadAndInboxIds(inGeneration(env, generation), false).threadId;
  return rankResult(ctx, result, { key, sender: env.senderName, rankIndex });
}

function findUnstoredResults(
  ctx: AnswerContext,
  mailIds: ReadonlyArray<string>,
): Array<RankedResult> {
  const unstored = findUnstoredMail(ctx, mailIds, ctx.isSuperseded);
  if (unstored.length === 0) return [];
  try {
    const generation = readCurrentGeneration(ctx);
    return unstored.map((env, index) => toUnstoredResult(ctx, env, generation, index));
  } catch {
    return [];
  }
}

/** Finds messages, notes and reminders, each account in its own index. */
export function findMessages(ctx: AnswerContext): Array<RankedResult> {
  const { kind } = ctx.reading;
  const accounts = ctx.accounts.filter(({ source }) => {
    const found = KIND_OF_SOURCE[source];
    if (found === undefined || (kind !== undefined && kind !== found)) return false;
    return !(ctx.reading.isFromWho && (found === "note" || found === "reminder"));
  });
  const stored = accounts.flatMap((account) => {
    if (ctx.isSuperseded()) return [];
    const rows = findItemRows(ctx, account, ctx.terms);
    const foundByName = pickFoundByName(ctx, account, rows);
    return rows.map((row, index) => toItemResult(ctx, row, index, foundByName.has(row.rowid)));
  });
  const mailIds = accounts.filter(({ source }) => source === "mail").map(({ id }) => id);
  if (mailIds.length === 0 || ctx.isSuperseded()) return stored;
  return [...stored, ...findUnstoredResults(ctx, mailIds)];
}
