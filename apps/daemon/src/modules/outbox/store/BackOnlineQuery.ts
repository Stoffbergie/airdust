import type { DatabaseSync } from "node:sqlite";

import type {
  AwayNewsView,
  BackOnlineView,
  HeldReplyView,
  OutboxItemView,
} from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { queryLiveMovedEvents, readTimeAway, type TimeAway } from "../../../store/timeAway.ts";
import { CHAT_SOURCES_SQL } from "../../chat/store/chatSourcesSql.ts";
import { readRepeatedChats } from "../../chat/store/list/repeatedChats.ts";
import { queryOwnMailAddresses } from "../../mail/store/ownMail.ts";
import { ANSWERED_MEANWHILE } from "../waitReasons.ts";
import { queryOutboxItemsWhere } from "./OutboxItemsQuery.ts";

const MAX_NEWS = 200;
const IS_FROM_OTHERS_SQL = `(i.flags_mask & 8) = 0 AND i.id NOT LIKE 'msg-local-%'`;

interface AnswerRow {
  readonly id: string;
  readonly sender: string;
  readonly text: string;
  readonly writtenAt: number;
}

type StoredAnswer = HeldReplyView["answer"];

const ANSWER_COLUMNS_SQL = `i.id, i.sender_name AS sender, i.snippet AS text, i.created_at AS writtenAt`;

function readStoredAnswer(db: DatabaseSync, outboxId: string): StoredAnswer | undefined {
  const row = sqlGet<{ readonly answer_json: string | null }>(
    db,
    `SELECT json_extract(payload_json, '$.heldByAnswer') AS answer_json FROM outbox WHERE id = ?`,
    outboxId,
  );
  if (row?.answer_json === null || row?.answer_json === undefined) return undefined;
  return parseJsonSafe<StoredAnswer | undefined>(row.answer_json, undefined);
}

function readFallbackAnswer(
  db: DatabaseSync,
  reply: OutboxItemView,
  backAt: number,
): StoredAnswer | undefined {
  const { id: outboxId, accountId, channelId, inboxId, parentId } = reply;
  const hit =
    channelId === undefined
      ? sqlGet<AnswerRow>(
          db,
          `SELECT ${ANSWER_COLUMNS_SQL} FROM items i
           WHERE i.thread_id = COALESCE(
             (SELECT thread_id FROM inbox_items WHERE id = ?),
             (SELECT json_extract(payload_json, '$.threadId') FROM outbox WHERE id = ?)
           )
             AND i.created_at <= ?
             AND lower(i.sender_email) NOT IN (SELECT value FROM json_each(?))
           ORDER BY i.created_at DESC LIMIT 1`,
          inboxId ?? "",
          outboxId,
          backAt,
          JSON.stringify([...queryOwnMailAddresses(db, accountId)]),
        )
      : sqlGet<AnswerRow>(
          db,
          `SELECT ${ANSWER_COLUMNS_SQL} FROM items i
           WHERE ${parentId === undefined ? "i.container_id" : "i.parent_item_id"} = ?
             AND i.created_at <= ? AND ${IS_FROM_OTHERS_SQL}
           ORDER BY i.created_at DESC LIMIT 1`,
          parentId ?? channelId,
          backAt,
        );
  if (hit === undefined) return undefined;
  const { id, ...message } = hit;
  const files = sqlAll<{ readonly name: string; readonly sizeBytes: number }>(
    db,
    `SELECT filename AS name, size_bytes AS sizeBytes FROM attachments
     WHERE item_id = ? AND is_inline = 0`,
    id,
  );
  return { ...message, files: files.map((file) => ({ ...file })) };
}

function queryHeldReplies(db: DatabaseSync, fromMs: number, backAt: number): Array<HeldReplyView> {
  const replies = queryOutboxItemsWhere(
    db,
    `o.state = 'staged_no_send' AND o.provider_ref = ?
       AND json_extract(o.payload_json, '$.backOnlineDismissed') IS NULL
       AND coalesce(json_extract(o.payload_json, '$.heldAt'), o.updated_at) >= ?`,
    ANSWERED_MEANWHILE,
    fromMs,
  );
  return replies.flatMap((reply) => {
    const answer = readStoredAnswer(db, reply.id) ?? readFallbackAnswer(db, reply, backAt);
    return answer === undefined ? [] : [{ reply, answer }];
  });
}

/** The mail in the inbox that a held reply answers. An approved draft has a row of its own there. */
function listAnsweredMailIds(db: DatabaseSync, held: ReadonlyArray<HeldReplyView>): Array<string> {
  return sqlAll<{ readonly id: string }>(
    db,
    `SELECT n.id FROM outbox o
     JOIN inbox_items n ON n.kind = 'mail' AND n.account_id = o.account_id
       AND n.thread_id = o.payload_json ->> '$.threadId'
     WHERE o.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(held.map(({ reply }) => reply.id)),
  ).map(({ id }) => id);
}

interface ChatItemRow {
  readonly channelId: string;
  readonly source: AwayNewsView["source"];
  readonly accountId: string;
  readonly title: string;
  readonly itemId: string;
  readonly externalId: string;
  readonly parentItemId: string | null;
  readonly text: string;
  readonly at: number;
}

interface ContainerMeta {
  readonly id: string;
  readonly source: AwayNewsView["source"];
  readonly accountId: string;
  readonly title: string;
}

function groupNewChatRows(
  rows: ReadonlyArray<ChatItemRow>,
  included: ReadonlyMap<string, ContainerMeta>,
  repeated: ReturnType<typeof readRepeatedChats>,
  heldThreads: ReadonlySet<string>,
): Array<AwayNewsView> {
  const byChat = new Map<
    string,
    {
      readonly meta: ContainerMeta;
      readonly text: string;
      readonly at: number;
      readonly seen: Set<string>;
    }
  >();
  for (const row of rows) {
    if (row.parentItemId !== null && heldThreads.has(row.parentItemId)) continue;
    const preferredId =
      (repeated.get(row.channelId) ?? []).find((id) => included.has(id)) ?? row.channelId;
    const meta = included.get(preferredId) ?? {
      id: row.channelId,
      source: row.source,
      accountId: row.accountId,
      title: row.title,
    };
    const key = row.externalId || row.itemId;
    const existing = byChat.get(preferredId);
    if (existing === undefined) {
      byChat.set(preferredId, { meta, text: row.text, at: row.at, seen: new Set([key]) });
    } else {
      existing.seen.add(key);
    }
  }
  return [...byChat.values()]
    .map(({ meta, text, at, seen }) => ({
      kind: "chat" as const,
      id: meta.id,
      source: meta.source,
      accountId: meta.accountId,
      title: meta.title,
      text,
      count: seen.size,
      at,
    }))
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_NEWS);
}

function queryNewChats(
  db: DatabaseSync,
  fromMs: number,
  backAt: number,
  heldThreads: ReadonlySet<string>,
): Array<AwayNewsView> {
  const rows = sqlAll<ChatItemRow>(
    db,
    `SELECT c.id AS channelId, c.source, c.account_id AS accountId, c.name AS title,
       i.id AS itemId, i.external_id AS externalId, i.parent_item_id AS parentItemId,
       i.snippet AS text, i.created_at AS at
     FROM accounts a
     JOIN items i ON i.account_id = a.id AND i.created_at > ? AND i.created_at <= ?
     JOIN containers c ON c.id = i.container_id AND c.is_included = 1
     WHERE a.enabled = 1 AND a.source IN (${CHAT_SOURCES_SQL}) AND ${IS_FROM_OTHERS_SQL}
     ORDER BY i.created_at DESC`,
    fromMs,
    backAt,
  );
  const included = new Map(
    sqlAll<ContainerMeta>(
      db,
      `SELECT id, source, account_id AS accountId, name AS title
       FROM containers WHERE is_included = 1`,
    ).map((entry) => [entry.id, entry]),
  );
  return groupNewChatRows(rows, included, readRepeatedChats(db), heldThreads);
}

interface MailItemRow {
  readonly id: string;
  readonly source: AwayNewsView["source"];
  readonly accountId: string;
  readonly title: string;
  readonly text: string;
  readonly senderEmail: string;
  readonly at: number;
}

function queryNewInboxItems(db: DatabaseSync, fromMs: number, backAt: number): Array<AwayNewsView> {
  const rows = sqlAll<MailItemRow>(
    db,
    `SELECT n.id, n.source, n.account_id AS accountId,
       i.sender_name AS title, coalesce(nullif(i.subject, ''), n.title) AS text,
       i.sender_email AS senderEmail, i.created_at AS at
     FROM inbox_items n
     JOIN accounts a ON a.id = n.account_id AND a.enabled = 1
     JOIN items i ON i.thread_id = n.thread_id AND i.account_id = n.account_id
     WHERE n.kind = 'mail' AND n.state = 'open'
       AND i.created_at > ? AND i.created_at <= ?
     ORDER BY i.created_at DESC`,
    fromMs,
    backAt,
  );
  const ownByAccount = new Map<string, ReadonlySet<string>>();
  const seen = new Set<string>();
  const news: Array<AwayNewsView> = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    let own = ownByAccount.get(row.accountId);
    if (own === undefined) {
      own = queryOwnMailAddresses(db, row.accountId);
      ownByAccount.set(row.accountId, own);
    }
    if (row.senderEmail !== "" && own.has(row.senderEmail.toLowerCase())) continue;
    seen.add(row.id);
    news.push({
      kind: "inbox",
      id: row.id,
      source: row.source,
      accountId: row.accountId,
      title: row.title,
      text: row.text,
      count: 1,
      at: row.at,
    });
    if (news.length >= MAX_NEWS) break;
  }
  return news;
}

/** Finds the events that start at another time now, other than by a change made in Airdust. */
function queryMovedEvents(store: StoreDb, away: TimeAway, backAt: number): Array<AwayNewsView> {
  const moved = away.movedEvents ?? queryLiveMovedEvents(store, away);
  return moved.map((event) => ({
    ...event,
    kind: "moved-event",
    source: "calendar",
    text: "",
    count: 1,
    at: backAt,
  }));
}

/** Tells what was sent, what is new and which replies were held since the connection was lost. */
export function queryBackOnline(store: StoreDb): BackOnlineView | undefined {
  const { db } = store;
  const away = readTimeAway(store);
  if (away?.backAtMs === undefined) return undefined;
  const { backAtMs: backAt, fromMs } = away;
  const held = queryHeldReplies(db, fromMs, backAt);
  const told = new Set([
    ...held
      .filter(({ reply }) => reply.parentId === undefined)
      .map(({ reply }) => reply.channelId ?? reply.inboxId),
    ...listAnsweredMailIds(db, held),
  ]);
  const heldThreads = new Set(
    held.map(({ reply }) => reply.parentId).filter((id): id is string => id !== undefined),
  );
  return {
    backAt,
    held,
    sent: queryOutboxItemsWhere(
      db,
      `json_extract(o.payload_json, '$.hasWaited') = 1
         AND coalesce(json_extract(o.payload_json, '$.waitedAt'), o.created_at) >= ?
         AND o.updated_at >= ?
         AND o.state IN ('pending_undo', 'dispatching', 'confirmed', 'failed', 'uncertain')`,
      fromMs,
      fromMs,
    ),
    news: [
      ...queryNewInboxItems(db, fromMs, backAt),
      ...queryNewChats(db, fromMs, backAt, heldThreads),
      ...queryMovedEvents(store, away, backAt),
    ]
      .filter(({ id }) => !told.has(id))
      .sort((a, b) => b.at - a.at),
  };
}
