import type { ChatSourceId, SearchResultView, SourceKind } from "@airdust/contracts";

import type { StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import {
  describeLastMessage,
  LAST_MESSAGE_COLUMNS_SQL,
  type LastMessageRow,
  readFirstName,
} from "./ChatListQuery.ts";
import { describeEvent } from "./describeEvent.ts";
import { formatBytesLabel, sqlAll } from "./queryRows.ts";
import { mergeFoundCopies } from "./repeatedChats.ts";
import {
  buildVisibleItemCondition,
  compareOccurrences,
  compareToNow,
  resolveSearchTargetId,
} from "./SearchEntityQueries.ts";
import {
  type AnswerContext,
  isNamedPerson,
  keepOrder,
  type RankedResult,
  rankResult,
} from "./searchRanking.ts";
import type { ShelvedEvent, ShelvedFile } from "./searchShelf.ts";
import {
  foldText,
  matchesEverySearchTerm,
  matchesEverySearchTermInFields,
  matchesFilenameTerms,
  type SearchTerm,
} from "./searchText.ts";

const MAX_THINGS = 21;
const PICK_BY_ID = "IN (SELECT value FROM json_each(?))";

function isInTime({ reading }: AnswerContext, atMs: number): boolean {
  if (reading.when === undefined) return true;
  return reading.when.some(({ fromMs, toMs }) => atMs >= fromMs && atMs < toMs);
}

function overlapsTime({ reading }: AnswerContext, startAt: number, endAt: number): boolean {
  if (reading.when === undefined) return true;
  const finish = Math.max(endAt, startAt + 1);
  return reading.when.some(({ fromMs, toMs }) => startAt < toMs && finish > fromMs);
}

function exactWhoTerms(who: ReadonlyArray<SearchTerm>): Array<SearchTerm> {
  if (who.length === 0) return [];
  return [{ text: who.map((term) => term.text).join(" "), isPhrase: true }];
}

function matchesAnySender(
  fields: ReadonlyArray<string>,
  variants: ReadonlyArray<SearchTerm>,
): boolean {
  if (variants.length === 0) return true;
  return variants.some((variant) => matchesEverySearchTermInFields(fields, [variant]));
}

/** Puts rows in the order of the ids they were read by. */
function inOrder<Row extends { readonly id: string }>(
  ids: ReadonlyArray<string>,
  rows: ReadonlyArray<Row>,
): Array<Row> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

function dedupePickedEvents(events: Iterable<ShelvedEvent>, nowMs: number): Array<ShelvedEvent> {
  const seenKeys = new Set<string>();
  const picked: Array<ShelvedEvent> = [];
  const compare = (a: ShelvedEvent, b: ShelvedEvent) =>
    compareToNow(a, b, nowMs) ||
    Number(b.canAnswer) - Number(a.canAnswer) ||
    Number(b.canEdit) - Number(a.canEdit);
  for (const event of [...events].sort(compare)) {
    const keys = [event.eventKey, event.copyKey];
    if (keys.some((key) => seenKeys.has(key))) continue;
    picked.push(event);
    for (const key of keys) seenKeys.add(key);
    if (picked.length === MAX_THINGS) break;
  }
  return picked;
}

/** Picks one date of each series, those to come first and then the latest ones. */
function pickEvents(ctx: AnswerContext): Array<ShelvedEvent> {
  const isTitleOnly = ctx.narrowing?.isTitleOnly === true;
  const senderVariants = ctx.reading.isFromWho
    ? (ctx.narrowing?.sender ?? exactWhoTerms(ctx.reading.who))
    : [];
  const bySeries = new Map<string, ShelvedEvent>();
  for (const event of ctx.shelf.events) {
    if (!ctx.accountIds.has(event.accountId) || !overlapsTime(ctx, event.start_at, event.end_at)) {
      continue;
    }
    const fields = isTitleOnly ? [event.title] : event.fields;
    const organizerFields = [event.organizer, event.organizerEmailFolded];
    if (
      !matchesEverySearchTermInFields(fields, ctx.terms) ||
      !matchesAnySender(organizerFields, senderVariants)
    ) {
      continue;
    }
    const current = bySeries.get(event.seriesKey);
    if (current === undefined || compareOccurrences(event, current, ctx.nowMs) < 0) {
      bySeries.set(event.seriesKey, event);
    }
  }
  return dedupePickedEvents(bySeries.values(), ctx.nowMs);
}

/** Finds events by their title, place, notes and people. One in two calendars shows once. */
export function findEvents(ctx: AnswerContext): Array<RankedResult> {
  const results = pickEvents(ctx).map((event, rankIndex) => {
    const note = describeEvent(
      {
        isAllDay: event.isAllDay,
        isCancelled: event.is_cancelled === 1,
        durationMinutes: event.durationMinutes,
        organizerName: event.organizerName,
        organizerEmail: event.organizerEmail,
      },
      ctx.ownAddresses,
    );
    const result: SearchResultView = {
      id: event.id,
      kind: "event",
      source: "calendar",
      accountId: event.accountId,
      title: event.rawTitle,
      note,
      atMs: event.start_at,
      isAllDay: event.isAllDay,
      targetId: event.id,
    };
    return rankResult(ctx, result, {
      key: event.eventKey,
      sender: event.organizerName,
      rankIndex,
    });
  });
  return keepOrder(results);
}

function whoTermsForFile(
  ctx: AnswerContext,
  baseWho: ReadonlyArray<SearchTerm>,
  accountId: string,
): ReadonlyArray<SearchTerm> {
  if (!ctx.reading.isFromWho) return baseWho;
  const extra = ctx.narrowing?.senderByAccount?.get(accountId);
  return extra === undefined ? baseWho : [...baseWho, ...extra];
}

function pickFiles(ctx: AnswerContext): Array<string> {
  const { extension, isFromWho, words } = ctx.reading;
  const baseWho = isFromWho
    ? (ctx.narrowing?.sender ?? exactWhoTerms(ctx.reading.who))
    : exactWhoTerms(ctx.reading.who);
  const matched: Array<ShelvedFile> = [];
  for (const file of ctx.shelf.files) {
    if (!ctx.accountIds.has(file.accountId) || !isInTime(ctx, file.createdAt)) continue;
    if (extension !== undefined && file.extension !== extension) continue;
    const who = whoTermsForFile(ctx, baseWho, file.accountId);
    const peopleFields = isFromWho
      ? [file.sender, file.senderEmail]
      : [file.sender, file.senderEmail, file.chatName, file.name];
    if (matchesFilenameTerms(file.name, words) && matchesAnySender(peopleFields, who)) {
      matched.push(file);
    }
  }
  return mergeFoundCopies(matched, ctx.repeatedChats, (file) => file.chatId)
    .slice(0, MAX_THINGS)
    .map(({ id }) => id);
}

/** Finds files by their name and by who sent them, newest first. */
export function findFiles(ctx: AnswerContext): Array<RankedResult> {
  const ids = pickFiles(ctx);
  const rows = sqlAll<
    StoredMailIdentity & {
      readonly id: string;
      readonly filename: string;
      readonly size_bytes: number;
      readonly source: string;
      readonly item_id: string;
      readonly container_id: string | null;
      readonly parent_item_id: string | null;
      readonly sender_name: string;
      readonly inbox_id: string | null;
    }
  >(
    ctx.db,
    `SELECT a.id, a.filename, a.size_bytes, a.source, a.item_id, a.container_id,
            i.external_id, i.account_id, i.global_key, i.sender_email, i.created_at,
            i.parent_item_id, i.sender_name,
            (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = a.thread_id LIMIT 1) AS inbox_id
     FROM attachments a JOIN items i ON i.id = a.item_id
     WHERE a.id ${PICK_BY_ID} AND ${buildVisibleItemCondition("i")}`,
    JSON.stringify(ids),
  );
  return inOrder(ids, rows).map((row, rankIndex) => {
    const sender = isNamedPerson(ctx, row.sender_name) ? "" : readFirstName(row.sender_name);
    const result: SearchResultView = {
      id: row.id,
      kind: "file",
      source: row.source as SourceKind,
      accountId: row.account_id,
      title: row.filename,
      note: [sender, formatBytesLabel(row.size_bytes)].filter((part) => part !== "").join(", "),
      atMs: row.created_at,
      targetId: resolveSearchTargetId(row),
      chatId: row.container_id ?? undefined,
      threadParentId: row.parent_item_id ?? undefined,
    };
    return rankResult(ctx, result, { sender: row.sender_name, rankIndex });
  });
}

interface ChatRow extends LastMessageRow {
  readonly id: string;
  readonly account_id: string;
  readonly source: ChatSourceId;
  readonly kind: string;
  readonly name: string;
  readonly topic: string;
  readonly is_direct: number;
  readonly meta_latest_ms: number | null;
}

function pickChats(ctx: AnswerContext): {
  readonly ids: Array<string>;
  readonly matchTier: ReadonlyMap<string, number>;
} {
  const chats = sqlAll<{
    readonly id: string;
    readonly kind: string;
    readonly name: string;
    readonly topic: string;
    readonly workspace_name: string;
  }>(
    ctx.db,
    `SELECT id, kind, name, topic, workspace_name FROM containers
     WHERE account_id ${PICK_BY_ID} AND kind IN ('channel', 'dm') AND is_included = 1`,
    JSON.stringify([...ctx.accountIds]),
  ).map((chat) => ({
    id: chat.id,
    name: foldText(chat.name),
    topic: foldText(chat.topic),
    workspace: chat.kind === "channel" ? foldText(chat.workspace_name) : "",
  }));
  const isTitleOnly = ctx.narrowing?.isTitleOnly === true;
  const matchTier = new Map<string, number>();
  for (const { id, name, topic, workspace } of chats) {
    if (matchesEverySearchTerm(name, ctx.terms)) matchTier.set(id, 2);
    else if (!isTitleOnly && matchesEverySearchTermInFields([name, topic], ctx.terms)) {
      matchTier.set(id, 1);
    } else if (
      !isTitleOnly &&
      workspace !== "" &&
      matchesEverySearchTermInFields([name, topic, workspace], ctx.terms)
    ) {
      matchTier.set(id, 0);
    }
  }
  return { ids: [...matchTier.keys()], matchTier };
}

/** Finds whole chats by their name and topic. Not the ones from someone: a chat has no writer. */
export function findChats(ctx: AnswerContext): Array<RankedResult> {
  if (ctx.reading.isFromWho) return [];
  const { ids, matchTier } = pickChats(ctx);
  if (ids.length === 0) return [];
  const rows = sqlAll<ChatRow>(
    ctx.db,
    `SELECT c.id, c.account_id, c.source, c.kind, c.name, c.topic,
            NULLIF(CAST(json_extract(c.meta_json, '$.latestMs') AS INTEGER), 0) AS meta_latest_ms,
            c.kind = 'dm' AND NOT coalesce(e.value_norm = c.external_id
              AND c.external_id NOT LIKE '%@unq.gbl.spaces', 0) AS is_direct,
            ${LAST_MESSAGE_COLUMNS_SQL}
     FROM containers c
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     LEFT JOIN items m ON m.rowid = (
       SELECT i.rowid FROM items i WHERE i.container_id = c.id AND (i.flags_mask & 64) = 0
       ORDER BY i.created_at DESC LIMIT 1)
     WHERE c.id ${PICK_BY_ID}`,
    JSON.stringify(ids),
  );
  const activityOf = (row: ChatRow): number | null => row.last_ms ?? row.meta_latest_ms;
  const sorted = rows
    .filter((row) => {
      const atMs = activityOf(row);
      return atMs === null ? ctx.reading.when === undefined : isInTime(ctx, atMs);
    })
    .sort((a, b) => {
      const tierDiff = (matchTier.get(b.id) ?? 0) - (matchTier.get(a.id) ?? 0);
      return (
        tierDiff || (activityOf(b) ?? 0) - (activityOf(a) ?? 0) || a.name.localeCompare(b.name)
      );
    });
  return mergeFoundCopies(sorted, ctx.repeatedChats, (row) => row.id)
    .slice(0, MAX_THINGS)
    .map((row, rankIndex) => {
      const activityMs = activityOf(row) ?? undefined;
      const result: SearchResultView = {
        id: row.id,
        kind: "chat",
        source: row.source,
        accountId: row.account_id,
        title: row.name,
        note: row.last_ms === null ? row.topic : describeLastMessage(row, row.is_direct === 0),
        atMs: activityMs,
        isInChannel: row.kind === "channel",
        chatId: row.id,
      };
      return rankResult(ctx, result, { sender: row.is_direct === 1 ? row.name : "", rankIndex });
    });
}
