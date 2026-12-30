import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import type { ChatSourceId, OutboxItemView, OutboxPersonView } from "@airdust/contracts";
import { nameMailbox } from "@airdust/shared/automaticMail";
import { isChatSource } from "@airdust/shared/chatSources";
import { parseMailAddresses } from "@airdust/shared/mailAddresses";

import { describeOwnWhen } from "../outbox/mailMeetingText.ts";
import { isBehindStuckPartSql } from "../outbox/outboxLanes.ts";
import { parseOutgoingFiles } from "../outbox/outgoingFiles.ts";
import { toReplySubject } from "../outbox/replyContext.ts";
import { readUnsentReason } from "../outbox/waitReasons.ts";
import { readWritten } from "../outbox/writtenContent.ts";
import { describeChatDelivery, OUTBOX_REF_SQL } from "./chatDelivery.ts";
import { CreatePayload, NEW_EVENT_KINDS, NEW_EVENT_KINDS_SQL } from "./meetingPayload.ts";
import { readNewEventProblem } from "./MeetingQueries.ts";
import { parseJsonSafe, sqlAll } from "./queryRows.ts";
import type { SnapshotParts } from "./SnapshotParts.ts";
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
  uncertain: "uncertain",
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
}

type ReadText = (key: string) => string;

/** A reply that a connection sends by itself waits a minute first, and can be stopped until then. */
function readState(row: OutboxItemRow): OutboxItemView["state"] {
  const { state, provider_ref, sending_agent, waits_for_part } = row;
  const isWaiting = provider_ref !== null || sending_agent !== null || waits_for_part === 1;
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
  return [...paragraphs, text("closingText")].filter((part) => part.length > 0).join("\n\n");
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
    canOnlyLook: delivery?.canOnlyLook,
    title: row.chat_name ?? text("channelName"),
    people: [],
    fileNames,
    inboxId: text("inboxId") || undefined,
    channelId: text("channelId") || undefined,
    parentId: text("parentId") || undefined,
  } as const;
}

const isMeetingPayload = Schema.is(CreatePayload);

/** Describes an event of a connection, with the words the person reads it in. */
function mapEvent(row: OutboxItemRow, payload: Record<string, unknown>, text: ReadText) {
  if (!isMeetingPayload(payload)) return { ...mapMail(row, payload, text), kind: "event" } as const;
  const { meeting } = payload;
  const people = meeting.people.map(({ name, email }) => ({
    name: nameMailbox(name, email),
    address: email,
  }));
  return {
    kind: "event",
    source: "calendar",
    reason: readNewEventProblem(row, payload.made !== undefined),
    isInCalendar: payload.made !== undefined,
    title: meeting.title,
    text: [describeOwnWhen(meeting), meeting.locationName, meeting.description]
      .filter(Boolean)
      .join("\n"),
    people,
    fileNames: [],
    inboxId: undefined,
  } as const;
}

function describeRow(row: OutboxItemRow, payload: Record<string, unknown>, text: ReadText) {
  if (NEW_EVENT_KINDS.includes(row.kind)) return mapEvent(row, payload, text);
  const isDraftChat = row.kind === "agent_draft_approve" && text("kind") !== "mail";
  const isChat = row.kind === "chat_message" || row.kind === "chat_thread_reply" || isDraftChat;
  return isChat ? mapChat(row, payload, text) : mapMail(row, payload, text);
}

function mapItem(row: OutboxItemRow): OutboxItemView {
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  const text = (key: string) => (typeof payload[key] === "string" ? payload[key] : "");
  const state = readState(row);
  const mayBeSent = payload["mayHaveBeenSent"] === 1 || state === "uncertain";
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
       ${OUTBOX_REF_SQL} AS provider_ref,
       o.payload_json, o.created_at, c.source, c.name AS chat_name, ii.title AS inbox_subject,
       d.agent_name AS sending_agent, ${isBehindStuckPartSql("o")} AS waits_for_part,
       (SELECT m.id FROM inbox_items m WHERE d.kind = 'mail' AND m.kind = 'mail'
         AND m.account_id = o.account_id AND m.thread_id = o.payload_json ->> '$.threadId'
         AND m.state <> 'deleted' LIMIT 1) AS answered_inbox_id
     FROM outbox o
     LEFT JOIN drafts d ON d.id = o.payload_json ->> '$.draftId'
       AND o.payload_json ->> '$.sentByAgent' = 1
     LEFT JOIN containers c ON c.id = json_extract(o.payload_json, '$.channelId')
     LEFT JOIN inbox_items ii ON ii.id = json_extract(o.payload_json, '$.inboxId')
     WHERE (${condition})
       AND (o.kind IN ('mail_new', 'mail_reply', 'chat_message', 'chat_thread_reply', 'agent_draft_approve')
         OR o.kind IN (${NEW_EVENT_KINDS_SQL}) AND o.payload_json ->> '$.draftId' IS NOT NULL)
     ORDER BY o.created_at, o.rowid`,
    ...params,
  ).map(mapItem);
}

/** Lists every mail and chat message that is not known to have gone out. */
function queryOutboxItems(db: DatabaseSync): Array<OutboxItemView> {
  return queryOutboxItemsWhere(db, `o.state NOT IN ('confirmed', 'cancelled')`);
}

/** What the snapshot shows of the outbox: the mail that did not go out, and everything in it. */
export function readUnsentItems(db: DatabaseSync, parts: SnapshotParts, nowMs: number) {
  return {
    unsentMail: queryUnsentMail(db),
    outboxItems: parts.read("outboxItems", nowMs, { inputs: [], read: () => queryOutboxItems(db) }),
  };
}
