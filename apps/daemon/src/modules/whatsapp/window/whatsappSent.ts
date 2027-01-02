// @effect-diagnostics globalDate:off
import { asRecord } from "../../../formats/jsonValue.ts";
import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { ChatBodyBuilder } from "../../chat/messages/chatBody.ts";
import type { ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import { buildChatContainerId } from "../../chat/store/list/chatContainerStore.ts";
import type { StoredChatBlock } from "../../chat/store/messages/chatQuotes.ts";
import { buildChatClientMessageId } from "../../outbox/chat/chatClientMessageId.ts";
import { isChatOff } from "../../outbox/sendPermission.ts";
import { appendWhatsAppText, type MentionedPeople } from "../whatsappText.ts";

/** WhatsApp notes times in whole seconds, by a clock that can differ a little from this Mac's. */
const CLOCK_MARGIN_MS = 10_000;
/** Longer than it takes to give WhatsApp a file in its window. */
const FILE_ARRIVES_WITHIN_MS = 2 * 60_000;
const NOBODY_NAMED: MentionedPeople = new Map();

/** A file on its way, as far as it can be recognised in the conversation. */
interface SentFile {
  readonly name: string;
  readonly mimeType: string;
}

/** What WhatsApp was given: a text, or a file by itself. */
export interface SentContent {
  readonly text: string;
  /** The message it answers. */
  readonly answersId?: string | undefined;
  /** Whether it can arrive without the message it answers, as a later try may still quote that. */
  readonly mayLackQuote?: boolean | undefined;
  readonly file?: SentFile | undefined;
}

interface HandedOverMessage extends SentContent {
  readonly outboxId: string;
  readonly containerId: string;
  readonly handedOverAtMs: number;
  /** When it was last handed over, which is later when it was sent again. */
  readonly lastAtMs: number;
  /** Messages with the same text that were there before, also without what it answers. */
  readonly earlierIds: ReadonlyArray<string>;
}

/** The chat that is read, by every id a message may have been sent to it under. */
interface SentTo {
  readonly accountId: string;
  readonly containerId: string;
  readonly chatIds: ReadonlyArray<string>;
}

/** The words somebody wrote, without the message they answer, however their spaces are kept. */
function readOwnText({ blocks }: Pick<ParsedChatMessage, "blocks">): string {
  const stored: ReadonlyArray<StoredChatBlock> = blocks;
  return stored
    .filter(({ quotedExternalId }) => quotedExternalId === undefined)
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

/** What a file is without its name. A moving picture can become a video in WhatsApp. */
function listKinds({ mimeType }: SentFile): ReadonlyArray<string> {
  if (mimeType === "image/gif") return ["image", "video"];
  const [kind = ""] = mimeType.split("/");
  return ["image", "video", "audio"].includes(kind) ? [kind] : [];
}

/** Pictures, videos and sounds lose their name in WhatsApp. */
function isSameFile(sent: SentFile, arrived: SentFile): boolean {
  const arrivedKinds = listKinds(arrived);
  if (listKinds(sent).some((kind) => arrivedKinds.includes(kind))) return true;
  const [sentName, arrivedName] = [sent.name, arrived.name].map((name) => name.normalize("NFC"));
  return sentName === arrivedName || sentName?.replace(/\.[^.]*$/, "") === arrivedName;
}

function findAnsweredId({ blocks }: ParsedChatMessage): string | undefined {
  const stored: ReadonlyArray<StoredChatBlock> = blocks;
  return stored.find(({ quotedExternalId }) => quotedExternalId !== undefined)?.quotedExternalId;
}

/** Whether a message is the text or answer alone, or has the file, that was given to WhatsApp. */
function isSameContent(content: SentContent, message: ParsedChatMessage): boolean {
  const { answersId, mayLackQuote = false, file, text } = content;
  const answeredId = findAnsweredId(message);
  const isSameAnswer = answeredId === answersId || (mayLackQuote && answeredId === undefined);
  if (readOwnText(message) !== text || !isSameAnswer) return false;
  if (file === undefined) return message.files.length === 0;
  return message.files.some((arrived) => isSameFile(file, arrived));
}

/** Refuses what would arrive in a chat that is off, when that is not the one it was written in. */
export function findRefusalThere(
  { store, session }: { readonly store: StoreDb; readonly session: { readonly accountId: string } },
  listedId: string | undefined,
): string | undefined {
  if (listedId === undefined) return undefined;
  const containerId = buildChatContainerId(session.accountId, listedId);
  return isChatOff(store, session.accountId, containerId) ? "error:channel_disabled" : undefined;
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
  message: SentContent & {
    readonly inChat: ReadonlyArray<ParsedChatMessage>;
    /** Whether WhatsApp shows the conversation it goes to. */
    readonly isInSight: boolean;
  },
): boolean {
  const { answersId, mayLackQuote, file } = message;
  const content = {
    text: toSentText(message.text),
    answersId,
    mayLackQuote,
    ...(file !== undefined && { file: { name: file.name, mimeType: file.mimeType } }),
  };
  const earlierIds = message.inChat
    .filter((earlier) => isSameContent({ ...content, mayLackQuote: true }, earlier))
    .map(({ externalId }) => externalId);
  const nowMs = Date.now();
  const isOutOfSight = !message.isInSight;
  const handedOver = JSON.stringify({
    ...content,
    handedOverAtMs: nowMs,
    earlierIds,
    isOutOfSight,
  });
  const kept = store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(
         json_insert(payload_json, '$.handedOver', json(?)), '$.handedOver.lastAtMs', ?)
       WHERE id = ? AND state = 'dispatching'`,
    )
    .run(handedOver, nowMs, outboxId);
  return kept.changes > 0;
}

/** Takes that back when WhatsApp certainly did not get it, so nothing is mistaken for it. */
export function forgetHandedOver(store: StoreDb, outboxId: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_remove(payload_json, '$.handedOver')
       WHERE id = ? AND state = 'dispatching'`,
    )
    .run(outboxId);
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
  { accountId, chatIds }: SentTo,
): ReadonlyArray<HandedOverMessage> {
  return sqlAll<{
    readonly outboxId: string;
    readonly containerId: string;
    readonly handedOver: string;
  }>(
    store.db,
    `SELECT o.id AS outboxId, c.id AS containerId,
       json_extract(o.payload_json, '$.handedOver') AS handedOver
     FROM outbox o JOIN containers c ON c.id = json_extract(o.payload_json, '$.channelId')
     WHERE o.account_id = ? AND c.external_id IN (SELECT value FROM json_each(?))
       AND o.state NOT IN ('confirmed', 'cancelled') AND handedOver IS NOT NULL
     ORDER BY o.created_at, o.rowid`,
    accountId,
    JSON.stringify(chatIds),
  ).map(({ handedOver, ...row }) => ({ ...row, ...JSON.parse(handedOver) }));
}

/**
 * Takes a message along to the chat it arrived in, when that has become one with the chat it was
 * written in. One that is on its way is settled by whoever sends it.
 */
function moveToChat(store: StoreDb, outboxId: string, containerId: string): void {
  const moved = store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.channelId', ?)
       WHERE id = ? AND state <> 'dispatching'`,
    )
    .run(containerId, outboxId);
  if (moved.changes === 0) return;
  store.db
    .prepare(
      `UPDATE items SET container_id = ?1, thread_id = ?1
       WHERE id = (SELECT op_id FROM outbox WHERE id = ?2)`,
    )
    .run(containerId, outboxId);
}

/**
 * Whether a message is not older than what was given to WhatsApp. A file that has no name to know
 * it by also has to arrive soon after, or any later picture would be taken for it.
 */
function isInTime(
  { file, handedOverAtMs, lastAtMs }: HandedOverMessage,
  arrivedAtMs: number,
): boolean {
  if (arrivedAtMs < handedOverAtMs - CLOCK_MARGIN_MS) return false;
  if (file === undefined || listKinds(file).length === 0) return true;
  return [handedOverAtMs, lastAtMs].some(
    (atMs) => arrivedAtMs >= atMs - CLOCK_MARGIN_MS && arrivedAtMs <= atMs + FILE_ARRIVES_WITHIN_MS,
  );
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
 * Picks which of several messages that look the same has arrived: the one handed over last before
 * that. An earlier one would have been there before the next was handed over.
 */
function pickLastBefore(
  sent: ReadonlyArray<HandedOverMessage>,
  arrivedAtMs: number,
): HandedOverMessage | undefined {
  const latestMs = arrivedAtMs + CLOCK_MARGIN_MS;
  const triedAtMs = ({ handedOverAtMs, lastAtMs }: HandedOverMessage) =>
    lastAtMs <= latestMs ? lastAtMs : handedOverAtMs;
  const before = sent.filter((message) => triedAtMs(message) <= latestMs);
  return before.toSorted((one, other) => triedAtMs(one) - triedAtMs(other)).at(-1) ?? sent[0];
}

/**
 * Gives messages that were sent from here the id Airdust knows them by. WhatsApp does not say who
 * wrote a message on this Mac, so they are found by their text or file, among what came after they
 * were handed over.
 */
export function recogniseSent(
  store: StoreDb,
  chat: SentTo & { readonly selfId: string },
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<ParsedChatMessage> {
  const waiting = new Set(listHandedOver(store, chat));
  if (waiting.size === 0) return messages;
  const settledIds = listSettledIds(store, chat.accountId);
  return messages.map((message) => {
    const { externalId, createdAtMs, senderSubjectId } = message;
    if (senderSubjectId !== chat.selfId || settledIds.has(externalId)) return message;
    const alike = [...waiting].filter(
      (given) =>
        isInTime(given, createdAtMs) &&
        !given.earlierIds.includes(externalId) &&
        isSameContent(given, message),
    );
    const sent = pickLastBefore(alike, createdAtMs);
    if (sent === undefined) return message;
    waiting.delete(sent);
    if (sent.containerId !== chat.containerId) moveToChat(store, sent.outboxId, chat.containerId);
    return { ...message, clientMessageId: buildChatClientMessageId("whatsapp", sent.outboxId) };
  });
}
