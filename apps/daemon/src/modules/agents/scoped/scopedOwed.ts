// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatSourceId } from "@airdust/contracts";

import { DAY_MS, sqlAll } from "../../../store/queryRows.ts";
import { getMailReader } from "../../appModules.ts";
import { isOwnAuthorKey } from "../../chat/store/list/chatWithSelf.ts";
import { IS_GROUP_SQL } from "../../chat/store/list/groupChat.ts";
import { createCopyNaming, readRepeatedChats } from "../../chat/store/list/repeatedChats.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { IS_SENT_SQL } from "../../chat/store/list/whoWaits.ts";
import { queryOwnMailAddresses } from "../../mail/store/ownMail.ts";
import { leaveOutCopies } from "./scopedChats.ts";
import { filterAccounts, formatLocalIso } from "./ScopedItem.ts";
import { readScopedItem } from "./ScopedReads.ts";
import type { OwnMailRequest, SearchRequest } from "./scopedSearch.ts";

/** How long ago the person can have asked. */
const OWED_FOR_MS = 30 * DAY_MS;
const OWN_FLAG = 8;
const IS_DIRECT_SQL = `(c.kind = 'dm' AND NOT ${IS_GROUP_SQL})`;
const IS_LATER_FROM_OTHERS = `other.created_at > own.created_at
  AND (other.flags_mask & ${String(OWN_FLAG | DELETED_FLAG)}) = 0`;
/** How many conversations are read before anything else gets a turn. */
const STEP = 20;
/** How far back a question can be before mails that ask nothing. */
const OWN_IN_A_ROW = 5;
/** Whether others reacted to a question or wrote after it where an answer would be. */
const IS_ANSWERED_SQL = `(EXISTS (SELECT 1 FROM json_each(own.reactions_json) reaction
    WHERE reaction.value ->> '$.count' > IFNULL(reaction.value ->> '$.meReacted', 0))
  OR (${IS_DIRECT_SQL} AND EXISTS (SELECT 1 FROM items other
    WHERE other.container_id = own.container_id AND ${IS_LATER_FROM_OTHERS}))
  OR EXISTS (SELECT 1 FROM items other
    WHERE other.parent_item_id = coalesce(own.parent_item_id, own.id)
      AND other.answers_item_id IS NULL AND ${IS_LATER_FROM_OTHERS})
  OR EXISTS (SELECT 1 FROM items other
    WHERE other.container_id = own.container_id AND other.answers_item_id = own.id
      AND ${IS_LATER_FROM_OTHERS}))`;
/** What mail programs put before the subject they answer or forward, like `Re:`. */
const SUBJECT_PREFIX = /^\s*\p{L}{1,4}:/u;
const LINK = /https?:\/\/\S*[^\s?!]/g;
const QUESTION = /(?:[^.!?\n]|\.(?=\S))*[?？؟][?？؟!]*(?![\p{L}\p{N}?？؟!])/gu;

type Described = Record<string, unknown>;

/** Gives the last question in a text, or nothing when it asks nothing. */
function findQuestion(text: string): string | undefined {
  return text
    .replaceAll(LINK, "")
    .match(QUESTION)
    ?.findLast((question) => /\p{L}/u.test(question))
    ?.trim();
}

interface OwnQuestionRow {
  readonly id: string;
  readonly chat_id: string;
  readonly account_id: string;
  readonly source: ChatSourceId;
  readonly kind: string;
  readonly name: string;
  readonly peer: string | null;
  readonly thread_id: string;
  readonly snippet: string;
  readonly created_at: number;
  readonly is_answered: number;
}

/**
 * Lists what the person asked in chats and nobody wrote or reacted after: in a direct message
 * anything counts as an answer, and in a channel or group only what is in the thread or quotes it.
 */
function listChatQuestions(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  sinceMs: number,
): ReadonlyArray<Described> {
  const rows = sqlAll<OwnQuestionRow>(
    db,
    `SELECT own.id, own.container_id AS chat_id, own.account_id, c.source, c.kind, c.name,
            coalesce(own.parent_item_id, own.id) AS thread_id, own.snippet, own.created_at,
            ${IS_ANSWERED_SQL} AS is_answered,
            (SELECT lower(e.value_norm) FROM identity_endpoints e
             WHERE e.dm_id = c.id AND e.account_id = c.account_id AND c.kind = 'dm') AS peer
     FROM items own JOIN containers c ON c.id = own.container_id
     WHERE own.${filterAccounts(accountIds).sql} AND own.created_at > ? AND c.is_included = 1
       AND c.kind IN ('dm', 'channel') AND own.snippet GLOB '*[?？؟]*'
       AND ${IS_SENT_SQL}
       AND (own.flags_mask & ${String(OWN_FLAG | DELETED_FLAG)}) = ${String(OWN_FLAG)}
     ORDER BY own.created_at DESC`,
    ...accountIds,
    sinceMs,
  );
  const nameCopy = createCopyNaming(readRepeatedChats(db));
  const nameRow = ({ id, chat_id: channelId }: OwnQuestionRow) => nameCopy({ id, channelId });
  const answered = new Set(rows.filter((row) => row.is_answered === 1).map(nameRow));
  const asked = new Set<string>();
  const isLastQuestion = (row: OwnQuestionRow) => {
    const place = row.kind === "dm" ? row.chat_id : row.thread_id;
    if (asked.has(place) || findQuestion(row.snippet) === undefined) return false;
    asked.add(place);
    return true;
  };
  const questions = rows
    .filter((row) => !answered.has(nameRow(row)) && !isOwnAuthorKey(row, row.peer ?? ""))
    .filter(isLastQuestion);
  return leaveOutCopies(db, questions, ({ chat_id: chatId }) => chatId).map((row) => ({
    id: row.id,
    kind: "channel",
    chatId: row.chat_id,
    accountId: row.account_id,
    from: `to ${row.name}`,
    snippet: findQuestion(row.snippet),
    at: formatLocalIso(row.created_at),
  }));
}

/** Reads the address of someone in a mail, who can be written as `Ann <ann@k.example>`. */
function readAddress(person: string): string {
  return (/<([^>]*)>$/.exec(person)?.[1] ?? person).toLowerCase();
}

function listReceivers(mail: Described): ReadonlyArray<string> {
  return [mail["to"], mail["cc"]].flatMap((people) => (people ?? []) as ReadonlyArray<string>);
}

/** Whether a mail names receivers and all of them are this person. */
function isOnlyTo(mail: Described, isPerson: (person: string) => boolean): boolean {
  const receivers = listReceivers(mail);
  return receivers.length > 0 && receivers.every(isPerson);
}

/** Leaves out the mails whose main receivers were all asked again in a later one. */
function leaveOutAskedAgain(
  asked: ReadonlyArray<Described>,
  ownAddresses: ReadonlySet<string>,
): ReadonlyArray<Described> {
  const listAsked = (mail: Described) =>
    ((mail["to"] ?? []) as ReadonlyArray<string>)
      .map(readAddress)
      .filter((address) => !ownAddresses.has(address));
  return asked.filter((mail, index) => {
    const later = asked.slice(index + 1);
    const askedLater = new Set(later.flatMap(listAsked));
    return later.length === 0 || listAsked(mail).some((address) => !askedLater.has(address));
  });
}

/** Which mail conversation to read, and since when a question in it counts. */
interface MailQuestionRequest {
  readonly id: string;
  readonly sinceMs: number;
}

/** Reads what a mail conversation still asks in the mails of the person since the last answer. */
function readMailQuestion(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { id, sinceMs }: MailQuestionRequest,
): ReadonlyArray<Described> {
  const request = { id, offset: 0, limit: OWN_IN_A_ROW, isFull: false };
  const item = readScopedItem(db, accountIds, request);
  if (item?.kind !== "mail") return [];
  const ownAddresses = queryOwnMailAddresses(db);
  const isOwnPerson = (person: string) => ownAddresses.has(readAddress(person));
  const isOwn = (mail: Described) => isOwnPerson(String(mail["from"]));
  const mails = item["messages"] as ReadonlyArray<Described>;
  const sinceAnswer = mails.slice(mails.findLastIndex((mail) => !isOwn(mail)) + 1);
  const subject = SUBJECT_PREFIX.test(item.title) ? undefined : findQuestion(item.title);
  const isNobodyElseIn = item["nextOffset"] === undefined && sinceAnswer.length === mails.length;
  const first = isNobodyElseIn ? mails[0] : undefined;
  const readAsked = (mail: Described) =>
    findQuestion(String(mail["text"])) ?? (mail === first ? subject : undefined);
  const asked = sinceAnswer
    .filter((mail) => !isOnlyTo(mail, isOwnPerson))
    .filter((mail) => readAsked(mail) !== undefined && Date.parse(String(mail["at"])) >= sinceMs);
  const { accountId, title } = item;
  const isAnsweredElsewhere = (mail: Described) =>
    getMailReader().threads.hasLaterMail(title, {
      accountIds,
      addresses: listReceivers(mail)
        .map(readAddress)
        .filter((address) => !ownAddresses.has(address)),
      afterMs: Date.parse(String(mail["at"])),
    });
  const open = leaveOutAskedAgain(asked, ownAddresses).filter((mail) => !isAnsweredElsewhere(mail));
  return open.map((mail) => ({
    id: mail["id"],
    kind: "mail",
    accountId,
    from: `to ${listReceivers(mail)
      .filter((person) => !isOwnPerson(person))
      .join(", ")}`,
    title,
    snippet: readAsked(mail),
    at: mail["at"],
  }));
}

/** As of when to look, for which kind when not all, and how to find the person's own mail. */
export interface OwedRequest {
  readonly nowMs: number;
  readonly kind: SearchRequest["kind"];
  readonly searchOwnMail: (request: OwnMailRequest) => Promise<ReadonlyArray<Described>>;
}

/** Lists what the person asked others in the last month and has no answer to, the newest first. */
export async function listOwed(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { nowMs, kind, searchOwnMail }: OwedRequest,
): Promise<ReadonlyArray<Described>> {
  const range = { fromMs: nowMs - OWED_FOR_MS, toMs: nowMs };
  const hasMail = kind === undefined || kind === "mail";
  const ownMails = hasMail ? await searchOwnMail({ range, accountIds }) : [];
  const readQuestions = ({ id }: Described) =>
    readMailQuestion(db, accountIds, { id: String(id), sinceMs: range.fromMs });
  const mails: Array<Described> = [];
  for (let start = 0; start < ownMails.length; start += STEP) {
    const step = ownMails.slice(start, start + STEP);
    mails.push(...getMailReader().threads.shareReads(() => step.flatMap(readQuestions)));
    await NodeTimersPromises.setImmediate();
  }
  const uniqueMails = new Map(mails.map((mail) => [mail["id"], mail])).values();
  const chats = kind === "mail" ? [] : listChatQuestions(db, accountIds, range.fromMs);
  return [...chats, ...uniqueMails].toSorted(
    (a, b) => Date.parse(String(b["at"])) - Date.parse(String(a["at"])),
  );
}
