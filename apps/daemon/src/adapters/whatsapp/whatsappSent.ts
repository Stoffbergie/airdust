// @effect-diagnostics globalDate:off
import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { ChatBodyBuilder } from "../chatBody.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import { asRecord } from "../jsonValue.ts";
import { appendWhatsAppText, type MentionedPeople } from "./whatsappText.ts";

/** WhatsApp notes times in whole seconds, by a clock that can differ a little from this Mac's. */
const CLOCK_MARGIN_MS = 10_000;
const SECOND_MS = 1000;
const NOBODY_NAMED: MentionedPeople = new Map();

interface HandedOverMessage {
  readonly outboxId: string;
  readonly text: string;
  readonly handedOverAtMs: number;
  /** When it was last handed over, which is later when it was sent again. */
  readonly lastAtMs: number;
  /** Messages with the same text that were there before. */
  readonly earlierIds: ReadonlyArray<string>;
}

/** The words of a message, however its spaces and lines are kept. */
function readOwnText({ blocks }: Pick<ParsedChatMessage, "blocks">): string {
  return blocks
    .flatMap(({ spans }) => spans.map(({ text }) => text))
    .join(" ")
    .normalize("NFC")
    .replaceAll("\uFE0F", "")
    .replaceAll(/\s+/g, " ")
    .trim();
}

/** Reads a text the way it is read when it comes back, with its signs turned into looks. */
function toSentText(text: string): string {
  const body = new ChatBodyBuilder();
  appendWhatsAppText(body, text, NOBODY_NAMED);
  return readOwnText({ blocks: body.build() });
}

/** Whether a message still has to go out, and did not turn up in the conversation meanwhile. */
export function isBeingSent(store: StoreDb, outboxId: string): boolean {
  const sql = `SELECT 1 FROM outbox WHERE id = ? AND state = 'dispatching'`;
  return sqlGet(store.db, sql, outboxId) !== undefined;
}

/**
 * Notes that WhatsApp is about to get a message, to find it in the conversation afterwards. Tells
 * whether the message is still being sent, as it may have turned up there by now.
 */
export function rememberHandedOver(
  store: StoreDb,
  outboxId: string,
  message: {
    readonly text: string;
    readonly inChat: ReadonlyArray<ParsedChatMessage>;
    /** Whether WhatsApp shows the conversation it goes to. */
    readonly isInSight: boolean;
  },
): boolean {
  const text = toSentText(message.text);
  const earlierIds = message.inChat
    .filter((earlier) => readOwnText(earlier) === text)
    .map(({ externalId }) => externalId);
  const nowMs = Date.now();
  const isOutOfSight = !message.isInSight;
  const handedOver = JSON.stringify({ text, handedOverAtMs: nowMs, earlierIds, isOutOfSight });
  const kept = store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(
         json_insert(payload_json, '$.handedOver', json(?)), '$.handedOver.lastAtMs', ?)
       WHERE id = ? AND state = 'dispatching'`,
    )
    .run(handedOver, nowMs, outboxId);
  return kept.changes > 0;
}

/** Notes that a message went where Airdust cannot look, also once the conversation is back. */
export function noteOutOfSight(store: StoreDb, outboxId: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.handedOver.isOutOfSight', json('true'))
       WHERE id = ?`,
    )
    .run(outboxId);
}

/** Whether a message may be somewhere in WhatsApp where Airdust could not look for it. */
export function wentOutOfSight(payload: Readonly<Record<string, unknown>>): boolean {
  return asRecord(payload["handedOver"])["isOutOfSight"] === true;
}

function listHandedOver(
  store: StoreDb,
  accountId: string,
  externalId: string,
): ReadonlyArray<HandedOverMessage> {
  return sqlAll<{ readonly outboxId: string; readonly handedOver: string }>(
    store.db,
    `SELECT o.id AS outboxId, json_extract(o.payload_json, '$.handedOver') AS handedOver
     FROM outbox o JOIN containers c ON c.id = json_extract(o.payload_json, '$.channelId')
     WHERE o.account_id = ? AND c.external_id = ? AND o.state NOT IN ('confirmed', 'cancelled')
       AND handedOver IS NOT NULL
     ORDER BY o.created_at, o.rowid`,
    accountId,
    externalId,
  ).map((row) => ({ outboxId: row.outboxId, ...JSON.parse(row.handedOver) }));
}

function listSettledIds(store: StoreDb, accountId: string): ReadonlySet<string> {
  const rows = sqlAll<{ readonly ref: string }>(
    store.db,
    `SELECT provider_ref AS ref FROM outbox
     WHERE account_id = ? AND state = 'confirmed' AND provider_ref IS NOT NULL`,
    accountId,
  );
  return new Set(rows.map(({ ref }) => ref.replace(/^whatsapp:/, "")));
}

/**
 * Picks which of several messages with the same text has arrived: the one handed over last before
 * that. An earlier one would have been there before the next was handed over.
 */
function pickLastBefore(
  sent: ReadonlyArray<HandedOverMessage>,
  arrivedAtMs: number,
): HandedOverMessage | undefined {
  const latestMs = arrivedAtMs + SECOND_MS;
  const triedAtMs = ({ handedOverAtMs, lastAtMs }: HandedOverMessage) =>
    lastAtMs <= latestMs ? lastAtMs : handedOverAtMs;
  const before = sent.filter((message) => triedAtMs(message) <= latestMs);
  return before.toSorted((one, other) => triedAtMs(one) - triedAtMs(other)).at(-1) ?? sent[0];
}

/**
 * Gives messages that were sent from here the id Airdust knows them by. WhatsApp does not say who
 * wrote a message on this Mac, so they are found by their text, among what came after they were
 * handed over.
 */
export function recogniseSent(
  store: StoreDb,
  chat: { readonly accountId: string; readonly externalId: string; readonly selfId: string },
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<ParsedChatMessage> {
  const waiting = new Set(listHandedOver(store, chat.accountId, chat.externalId));
  if (waiting.size === 0) return messages;
  const settledIds = listSettledIds(store, chat.accountId);
  return messages.map((message) => {
    const { externalId, createdAtMs, senderSubjectId } = message;
    if (senderSubjectId !== chat.selfId || settledIds.has(externalId)) return message;
    const words = readOwnText(message);
    const alike = [...waiting].filter(
      ({ text, handedOverAtMs, earlierIds }) =>
        text === words &&
        createdAtMs >= handedOverAtMs - CLOCK_MARGIN_MS &&
        !earlierIds.includes(externalId),
    );
    const sent = pickLastBefore(alike, createdAtMs);
    if (sent === undefined) return message;
    waiting.delete(sent);
    return { ...message, clientMessageId: buildChatClientMessageId("whatsapp", sent.outboxId) };
  });
}
