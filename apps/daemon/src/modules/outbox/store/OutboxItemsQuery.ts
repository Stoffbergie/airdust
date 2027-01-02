import type { DatabaseSync } from "node:sqlite";

import type { ChatSourceId, OutboxItemView, OutboxPersonView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";
import { nameMailbox } from "@airdust/shared/mail/automaticMail";
import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import type { SnapshotParts } from "../../../store/SnapshotParts.ts";
import { DRAFT_EVENT_KINDS, DRAFT_EVENT_KINDS_SQL } from "../../calendar/store/meetingPayload.ts";
import { describeChatDelivery } from "../../chat/store/messages/chatDelivery.ts";
import { describeAnswered } from "../../chat/store/messages/chatQuotes.ts";
import { readQueuedReaction } from "../chat/agentReaction.ts";
import { toReplySubject } from "../mail/replyContext.ts";
import { isBehindUnsentPartSql } from "../outboxLanes.ts";
import { parseOutgoingFiles } from "../outgoingFiles.ts";
import { readUnsentReason } from "../waitReasons.ts";
import { readWritten } from "../writtenContent.ts";
import { describeOutboxEvent } from "./outboxEvent.ts";
import { queryUnsentMail } from "./UnsentMailQuery.ts";

const KINDS: Readonly<Record<string, OutboxItemView["kind"]>> = {
  mail_new: "new-mail",
  mail_reply: "mail-reply",
  agent_draft_approve: "agent-draft",
};

const STATES: Readonly<Record<string, OutboxItemView["state"]>> = {
  dispatching: "sending",
  staged_no_send: "held",
  failed: "failed",
  uncertain: "sent",
  confirmed: "sent",
};

interface OutboxItemRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly kind: string;
  readonly state: string;
  readonly provider_ref: string | null;
  readonly payload_json: string;
  readonly created_at: number;
  readonly source: string | null;
  readonly chat_name: string | null;
  readonly inbox_subject: string | null;
  /** The connection that sends it by itself, and the conversation that is in. */
  readonly sending_agent: string | null;
  readonly answered_inbox_id: string | null;
  readonly waits_for_part: number | null;
  /** The message a reaction is for, and the thread that is in. */
  readonly reacted_text: string | null;
  readonly reacted_root: string | null;
}

type ReadText = (key: string) => string;

function readState(row: OutboxItemRow): OutboxItemView["state"] {
  const { state, provider_ref, waits_for_part } = row;
  const isWaiting = provider_ref !== null || waits_for_part === 1;
  if (state === "pending_undo") return isWaiting ? "waiting" : "sending";
  return STATES[state] ?? "held";
}

function readDraftPeople(text: ReadText): Array<OutboxPersonView> {
  return ["toJson", "ccJson"].flatMap((key) =>
    parseJsonSafe<Array<{ readonly name?: string; readonly email: string }>>(
      text(key) || "[]",
      [],
    ).map(({ name, email }) => ({ name: nameMailbox(name ?? "", email), address: email })),
  );
}

function readPeople(row: OutboxItemRow, text: ReadText): Array<OutboxPersonView> {
  if (row.kind === "agent_draft_approve") return readDraftPeople(text);
  return [text("to") || text("recipients"), text("cc"), text("bcc")].flatMap((list) =>
    parseMailAddresses(list).addresses.map(({ name, address }) => ({
      name: nameMailbox(name, address),
      address,
    })),
  );
}

function readBody(row: OutboxItemRow, text: ReadText): string {
  if (row.kind !== "agent_draft_approve") return text("body");
  const paragraphs = parseJsonSafe<Array<string>>(text("bodyParagraphsJson") || "[]", []);
  const body = [...paragraphs, text("closingText")].filter((part) => part.length > 0).join("\n\n");
  const reactedText = row.reacted_text ?? "";
  return reactedText.trim() === "" ? body : `${body} · “${reactedText}”`;
}

function readDraftFileNames(text: ReadText): Array<string> {
  return parseJsonSafe<Array<{ readonly name?: string }>>(text("attachmentsJson") || "[]", [])
    .map(({ name }) => name?.trim() ?? "")
    .filter((name) => name.length > 0);
}

function readStringNames(raw: unknown): Array<string> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

function readMailFileNames(
  row: OutboxItemRow,
  payload: Record<string, unknown>,
  text: ReadText,
): Array<string> {
  if (row.kind === "agent_draft_approve") return readDraftFileNames(text);
  const files = parseOutgoingFiles(payload["attachments"]).map(({ name }) => name);
  if (row.kind !== "mail_new") return files;
  const original = parseOutgoingFiles([payload["original"]]).map(({ name }) => name);
  return [...files, ...original, ...readStringNames(payload["attachmentNames"])];
}

function readMailSubject(row: OutboxItemRow, text: ReadText): string {
  const stored = text("subject");
  if (stored.length > 0) return stored;
  if (row.kind === "mail_reply" && row.inbox_subject) return toReplySubject(row.inbox_subject);
  return "";
}

function mapMail(row: OutboxItemRow, payload: Record<string, unknown>, text: ReadText) {
  const people = readPeople(row, text);
  return {
    kind: KINDS[row.kind] ?? "new-mail",
    source: "mail",
    reason: readUnsentReason(row),
    title: people.map(({ name }) => name).join(", "),
    subject: readMailSubject(row, text),
    people,
    fileNames: readMailFileNames(row, payload, text),
    inboxId: row.answered_inbox_id ?? (text("inboxId") || undefined),
  } as const;
}

function readChatSource(row: OutboxItemRow): ChatSourceId {
  const source = row.source ?? row.account_id.split(":")[0];
  return isChatSource(source) ? source : "teams";
}

function mapChat(row: OutboxItemRow, payload: Record<string, unknown>, text: ReadText) {
  const delivery = describeChatDelivery({
    outbox_id: row.id,
    outbox_state: row.state,
    outbox_ref: row.provider_ref,
  });
  const waitsFor = row.state === "pending_undo" ? row.provider_ref : null;
  const isDraft = row.kind === "agent_draft_approve";
  const fileNames = isDraft
    ? readDraftFileNames(text)
    : [
        ...parseOutgoingFiles(payload["attachments"]).map(({ name }) => name),
        ...readStringNames(payload["attachmentNames"]),
      ];
  return {
    kind: isDraft ? "agent-draft" : "chat",
    source: readChatSource(row),
    reason: waitsFor ?? delivery?.reason,
    withoutQuote: delivery?.withoutQuote,
    title: row.chat_name ?? text("channelName"),
    people: [],
    fileNames,
    inboxId: text("inboxId") || undefined,
    channelId: readQueuedReaction(payload)?.channelId ?? (text("channelId") || undefined),
    parentId: row.reacted_root ?? (text("parentId") || undefined),
  } as const;
}

function describeRow(row: OutboxItemRow, payload: Record<string, unknown>, text: ReadText) {
  if (DRAFT_EVENT_KINDS.includes(row.kind)) {
    return (
      describeOutboxEvent(row, payload) ??
      ({ ...mapMail(row, payload, text), kind: "event" } as const)
    );
  }
  const isDraftChat = row.kind === "agent_draft_approve" && text("kind") !== "mail";
  const isChat = row.kind === "chat_message" || row.kind === "chat_thread_reply" || isDraftChat;
  return isChat ? mapChat(row, payload, text) : mapMail(row, payload, text);
}

function mapItem(db: DatabaseSync, row: OutboxItemRow): OutboxItemView {
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  const text = (key: string) => (typeof payload[key] === "string" ? payload[key] : "");
  const state = readState(row);
  const mayBeSent = payload["mayHaveBeenSent"] === 1;
  const writtenAt =
    typeof payload["writtenAt"] === "number" ? payload["writtenAt"] : row.created_at;
  return {
    id: row.id,
    accountId: row.account_id,
    accountAddress: row.account_address,
    state,
    sentBy: row.sending_agent ?? undefined,
    text: readBody(row, text),
    written: readWritten(payload["written"]),
    canChange:
      row.kind !== "agent_draft_approve" &&
      payload["draftId"] === undefined &&
      !mayBeSent &&
      state !== "sent" &&
      row.state !== "dispatching",
    writtenAt,
    answered: describeAnswered(db, text("answersId") || text("quotesId"), text("channelId")),
    ...describeRow(row, payload, text),
  };
}

/**
 * Lists the mails, chat messages and events of connections in the outbox that match an SQL
 * condition, in sending order.
 */
export function queryOutboxItemsWhere(
  db: DatabaseSync,
  condition: string,
  ...params: ReadonlyArray<string | number>
): Array<OutboxItemView> {
  return sqlAll<OutboxItemRow>(
    db,
    `SELECT o.id, o.account_id, o.account_address, o.kind, o.state,
       o.provider_ref,
       o.payload_json, o.created_at, c.source, c.name AS chat_name, ii.title AS inbox_subject,
       d.agent_name AS sending_agent, ${isBehindUnsentPartSql("o")} AS waits_for_part,
       (SELECT m.id FROM inbox_items m WHERE d.kind = 'mail' AND m.kind = 'mail'
         AND m.account_id = o.account_id AND m.thread_id = o.payload_json ->> '$.threadId'
         AND m.state <> 'deleted' LIMIT 1) AS answered_inbox_id,
       reacted.snippet AS reacted_text,
       iif(c.kind = 'channel', reacted.parent_item_id, NULL) AS reacted_root
     FROM outbox o
     LEFT JOIN drafts d ON d.id = o.payload_json ->> '$.draftId'
       AND o.payload_json ->> '$.sentByAgent' = 1
     LEFT JOIN containers c ON c.id = coalesce(
       o.payload_json ->> '$.channelId', o.payload_json ->> '$.reaction.channelId')
     LEFT JOIN items reacted ON reacted.id = o.payload_json ->> '$.reaction.itemId'
     LEFT JOIN inbox_items ii ON ii.id = json_extract(o.payload_json, '$.inboxId')
     WHERE (${condition})
       AND (o.kind IN ('mail_new', 'mail_reply', 'chat_message', 'chat_thread_reply', 'agent_draft_approve')
         OR o.kind IN (${DRAFT_EVENT_KINDS_SQL}) AND o.payload_json ->> '$.draftId' IS NOT NULL)
     ORDER BY o.created_at, o.rowid`,
    ...params,
  ).map((row) => mapItem(db, row));
}

/** Lists every mail and chat message that waits or was not sent. One on its way counts as sent. */
function queryOutboxItems(db: DatabaseSync): Array<OutboxItemView> {
  const isOpen = `o.state IN ('pending_undo', 'failed', 'staged_no_send')`;
  return queryOutboxItemsWhere(db, isOpen).filter(({ state }) => state !== "sending");
}

/** What the snapshot shows of the outbox: the mail that did not go out, and everything in it. */
export function readUnsentItems(db: DatabaseSync, parts: SnapshotParts, nowMs: number) {
  return {
    unsentMail: queryUnsentMail(db),
    outboxItems: parts.read("outboxItems", nowMs, { inputs: [], read: () => queryOutboxItems(db) }),
  };
}
