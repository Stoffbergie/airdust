// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatSourceId } from "@airdust/contracts";

import { shareEnvelopeIndex } from "../adapters/mail/sharedEnvelopeIndex.ts";
import { isOwnDirectMessage } from "./chatWithSelf.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { DAY_MS, sqlAll } from "./queryRows.ts";
import { leaveOutCopies } from "./scopedChats.ts";
import { filterAccounts, formatLocalIso } from "./ScopedItem.ts";
import { readScopedItem } from "./ScopedReads.ts";
import type { OwnMailRequest, SearchRequest } from "./scopedSearch.ts";
import { DELETED_FLAG } from "./shownInChannel.ts";

/** How long ago the person can have asked. */
const OWED_FOR_MS = 30 * DAY_MS;
const OWN_FLAG = 8;
const IS_LATER_FROM_OTHERS = `other.created_at > own.created_at
  AND (other.flags_mask & ${String(OWN_FLAG | DELETED_FLAG)}) = 0`;
/** How many conversations are read before anything else gets a turn. */
const STEP = 20;
const LINK = /https?:\/\/\S+/g;
const QUESTION = /(?:[^.!?\n]|\.(?=\S))*\?[?!]*(?![\p{L}\p{N}?!])/gu;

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
}

/**
 * Lists what the person asked in chats and nobody wrote or reacted after: in a direct message
 * anything counts as an answer, and in a channel only what is in the same thread.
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
            (SELECT lower(e.value_norm) FROM identity_endpoints e
             WHERE e.dm_id = c.id AND e.account_id = c.account_id AND c.kind = 'dm') AS peer
     FROM items own JOIN containers c ON c.id = own.container_id
     WHERE own.${filterAccounts(accountIds).sql} AND own.created_at > ? AND c.is_included = 1
       AND c.kind IN ('dm', 'channel') AND instr(own.snippet, '?') > 0
       AND (own.flags_mask & ${String(OWN_FLAG | DELETED_FLAG)}) = ${String(OWN_FLAG)}
       AND NOT EXISTS (SELECT 1 FROM json_each(own.reactions_json) reaction
         WHERE IFNULL(reaction.value ->> '$.meReacted', 0) = 0)
       AND NOT (c.kind = 'dm' AND EXISTS (SELECT 1 FROM items other
         WHERE other.container_id = own.container_id AND ${IS_LATER_FROM_OTHERS}))
       AND NOT EXISTS (SELECT 1 FROM items other
         WHERE other.parent_item_id = coalesce(own.parent_item_id, own.id)
           AND ${IS_LATER_FROM_OTHERS})
       AND NOT EXISTS (SELECT 1 FROM items other
         WHERE other.container_id = own.container_id AND other.answers_item_id = own.id
           AND ${IS_LATER_FROM_OTHERS})
     ORDER BY own.created_at DESC`,
    ...accountIds,
    sinceMs,
  );
  const asked = new Set<string>();
  const isLastQuestion = (row: OwnQuestionRow) => {
    const place = row.kind === "dm" ? row.chat_id : row.thread_id;
    if (asked.has(place) || findQuestion(row.snippet) === undefined) return false;
    asked.add(place);
    return true;
  };
  const questions = rows.filter((row) => !isOwnDirectMessage(row)).filter(isLastQuestion);
  return leaveOutCopies(db, questions, ({ chat_id: chatId }) => chatId).map((row) => ({
    id: row.id,
    kind: "channel",
    accountId: row.account_id,
    from: `to ${row.name}`,
    snippet: findQuestion(row.snippet),
    at: formatLocalIso(row.created_at),
  }));
}

/** Reads what a mail conversation still asks, when its last mail is one of the person's own. */
function readMailQuestion(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { id }: Described,
): ReadonlyArray<Described> {
  const request = { id: String(id), offset: 0, limit: 1, isFull: false };
  const item = readScopedItem(db, accountIds, request);
  if (item?.kind !== "mail") return [];
  const [last] = item["messages"] as ReadonlyArray<Described>;
  const sender = /<([^>]*)>$/.exec(String(last?.["from"]))?.[1] ?? "";
  const to = last?.["to"] as ReadonlyArray<string> | undefined;
  const question = findQuestion(String(last?.["text"]));
  const isOwn = queryOwnMailAddresses(db).has(sender.toLowerCase());
  if (last === undefined || !isOwn || question === undefined) return [];
  const { accountId, title } = item;
  const from = `to ${(to ?? []).join(", ")}`;
  return [
    { id: last["id"], kind: "mail", accountId, from, title, snippet: question, at: last["at"] },
  ];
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
  const mails: Array<Described> = [];
  for (let start = 0; start < ownMails.length; start += STEP) {
    const step = ownMails.slice(start, start + STEP);
    mails.push(
      ...shareEnvelopeIndex(() => step.flatMap((mail) => readMailQuestion(db, accountIds, mail))),
    );
    await NodeTimersPromises.setImmediate();
  }
  const uniqueMails = new Map(mails.map((mail) => [mail["id"], mail])).values();
  const chats = kind === "mail" ? [] : listChatQuestions(db, accountIds, range.fromMs);
  return [...chats, ...uniqueMails].toSorted(
    (a, b) => Date.parse(String(b["at"])) - Date.parse(String(a["at"])),
  );
}
