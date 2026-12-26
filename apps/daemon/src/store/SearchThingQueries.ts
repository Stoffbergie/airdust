import type { SearchResultView, SourceKind } from "@airdust/contracts";

import type { StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import {
  describeLastMessage,
  LAST_MESSAGE_COLUMNS_SQL,
  type LastMessageRow,
  readFirstName,
} from "./ChatListQuery.ts";
import { formatBytesLabel, sqlAll } from "./queryRows.ts";
import { mergeFoundCopies } from "./repeatedChats.ts";
import {
  buildVisibleItemCondition,
  compareOccurrences,
  compareToNow,
  resolveSearchTargetId,
} from "./SearchEntityQueries.ts";
import { type KnownPerson, joinSamePeople } from "./searchPeople.ts";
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

function formatLength(minutes: number): string {
  if (minutes < 60) return `${String(minutes)} min`;
  const rest = minutes % 60;
  return `${String(Math.floor(minutes / 60))} h${rest === 0 ? "" : ` ${String(rest)}`}`;
}

function dedupePickedEvents(events: Iterable<ShelvedEvent>, nowMs: number): Array<ShelvedEvent> {
  const byEvent = new Map<string, ShelvedEvent>();
  for (const event of [...events].sort((a, b) => compareToNow(a, b, nowMs))) {
    if (!byEvent.has(event.eventKey)) byEvent.set(event.eventKey, event);
    if (byEvent.size === MAX_THINGS) break;
  }
  return [...byEvent.values()];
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
    const isOwn = ctx.ownAddresses.has(event.organizerEmail.toLowerCase());
    const organizer = isOwn ? "" : readFirstName(event.organizerName);
    const length = event.isAllDay ? "All day" : formatLength(event.durationMinutes);
    const note = [organizer, length, event.is_cancelled === 1 ? "Cancelled" : ""];
    const result: SearchResultView = {
      id: event.id,
      kind: "event",
      source: "calendar",
      accountId: event.accountId,
      title: event.rawTitle,
      note: note.filter((part) => part !== "").join(", "),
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

function pickFiles(ctx: AnswerContext): Array<string> {
  const { extension, isFromWho, words } = ctx.reading;
  const who = isFromWho
    ? (ctx.narrowing?.sender ?? exactWhoTerms(ctx.reading.who))
    : exactWhoTerms(ctx.reading.who);
  const matched: Array<ShelvedFile> = [];
  for (const file of ctx.shelf.files) {
    if (!ctx.accountIds.has(file.accountId) || !isInTime(ctx, file.createdAt)) continue;
    if (extension !== undefined && file.extension !== extension) continue;
    const peopleFields = isFromWho
      ? [file.sender, file.senderEmail]
      : [file.sender, file.senderEmail, file.chatName, file.name];
    if (matchesEverySearchTerm(file.name, words) && matchesAnySender(peopleFields, who)) {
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
  readonly source: "teams" | "slack";
  readonly kind: string;
  readonly name: string;
  readonly topic: string;
  readonly is_direct: number;
  readonly meta_latest_ms: number | null;
}

function pickChats(ctx: AnswerContext): {
  readonly ids: Array<string>;
  readonly namedIds: ReadonlySet<string>;
} {
  const chats = sqlAll<{ readonly id: string; readonly name: string; readonly topic: string }>(
    ctx.db,
    `SELECT id, name, topic FROM containers
     WHERE account_id ${PICK_BY_ID} AND kind IN ('channel', 'dm') AND is_included = 1`,
    JSON.stringify([...ctx.accountIds]),
  ).map((chat) => ({ id: chat.id, name: foldText(chat.name), topic: foldText(chat.topic) }));
  const named = chats.filter(({ name }) => matchesEverySearchTerm(name, ctx.terms));
  const namedIds = new Set(named.map(({ id }) => id));
  const isTitleOnly = ctx.narrowing?.isTitleOnly === true;
  const about = isTitleOnly
    ? []
    : chats.filter(({ name, topic }) => matchesEverySearchTermInFields([name, topic], ctx.terms));
  return { ids: [...new Set([...named, ...about])].map(({ id }) => id), namedIds };
}

/** Finds whole chats by their name and topic. Not the ones from someone: a chat has no writer. */
export function findChats(ctx: AnswerContext): Array<RankedResult> {
  if (ctx.reading.isFromWho) return [];
  const { ids, namedIds } = pickChats(ctx);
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
      const namedDiff = Number(namedIds.has(b.id)) - Number(namedIds.has(a.id));
      return (
        namedDiff || (activityOf(b) ?? 0) - (activityOf(a) ?? 0) || a.name.localeCompare(b.name)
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

function toPersonResult(ctx: AnswerContext, person: KnownPerson): SearchResultView {
  return {
    id: `person:${person.accountId}:${person.subjectId}`,
    kind: "person",
    source: person.source,
    accountId: person.accountId,
    title: person.name,
    note: person.email ?? "",
    initials: person.initials,
    tint: person.tint,
    avatarUrl: ctx.findPicture(person.accountId, person.subjectId),
    email: person.email,
    chatId: person.chatId,
  };
}

/** Lists the people the accounts in view know, the one heard from last first. */
export function listPeopleInView(ctx: Pick<AnswerContext, "shelf" | "accountIds">) {
  return joinSamePeople(ctx.shelf.people.filter(({ accountId }) => ctx.accountIds.has(accountId)));
}

/**
 * Finds people by their name. They go after everything else, as a person has no time. A search for
 * what someone wrote finds nobody.
 */
export function findPeople(ctx: AnswerContext): Array<RankedResult> {
  if (ctx.reading.when !== undefined || ctx.reading.isFromWho) return [];
  return listPeopleInView(ctx)
    .filter(({ allNameWords }) =>
      allNameWords.some((words) => matchesEverySearchTerm(words.join(" "), ctx.terms)),
    )
    .slice(0, MAX_THINGS)
    .map((person, index) => {
      const result = toPersonResult(ctx, person);
      return { id: result.id, key: result.id, score: 1 / (100 + index), result };
    });
}
