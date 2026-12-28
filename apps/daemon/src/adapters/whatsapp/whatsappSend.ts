// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { readPlainText } from "@airdust/shared/writtenText";

import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import type { ChatOutboxMessage, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { readMessageText } from "../../outbox/writtenContent.ts";
import { CANNOT_LOOK, LOOK_IN_WHATSAPP } from "../../store/chatDelivery.ts";
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatDriver } from "../chatDriver.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import { openWhatsAppHidden } from "./whatsappApp.ts";
import { listKeptChatIds } from "./whatsappChats.ts";
import type { WhatsAppDb } from "./whatsappDatabase.ts";
import { createWhatsAppDriver, findListedChatId } from "./whatsappDriver.ts";
import { readWhatsAppChats, readWhatsAppSession, type WhatsAppSession } from "./whatsappFolder.ts";
import { describePhone } from "./whatsappIds.ts";
import { readWhatsAppPeople } from "./whatsappPeople.ts";
import {
  findRefusalThere,
  isBeingSent,
  noteOutOfSight,
  rememberHandedOver,
  wentOutOfSight,
} from "./whatsappSent.ts";
import { findSendShortcut, runSendShortcut, type WhatsAppLetter } from "./whatsappShortcut.ts";
import { toWhatsAppText } from "./whatsappWritten.ts";

const LOOK_INTERVAL_MS = 400;
const LOOK_AGAIN_MS = 5000;
const LOOK_AFTER_SEND_MS = 20_000;
const LOOK_AFTER_TROUBLE_MS = 10_000;

/** For a message that turned up in the conversation by itself, which settled it already. */
const SETTLED: OutboxDeliveryOutcome = { status: "uncertain", reason: "not_seen" };
/** While nobody can tell whether WhatsApp has it, so it may not be handed over again. */
const NOT_LOOKED: OutboxDeliveryOutcome = { status: "uncertain", reason: CANNOT_LOOK };

interface OutgoingMessage {
  readonly store: StoreDb;
  readonly outboxId: string;
  readonly externalId: string;
  readonly session: WhatsAppSession;
  readonly driver: ChatDriver;
}

function refuse(reason: string): OutboxDeliveryOutcome {
  return { status: "failed", reason: `error:${reason}` };
}

function readExternalId(store: StoreDb, row: ChatOutboxMessage): string | undefined {
  return sqlGet<{ readonly externalId: string }>(
    store.db,
    `SELECT external_id AS externalId FROM containers
     WHERE id = ? AND account_id = ? AND source = 'whatsapp'`,
    String(row.payload["channelId"]),
    row.accountId,
  )?.externalId;
}

/** Whether the person left a group or was taken out of it. WhatsApp keeps the conversation. */
function hasLeft(db: WhatsAppDb, externalId: string): boolean {
  const left = sqlGet(
    db,
    `SELECT 1 FROM ZWACHATSESSION s JOIN ZWAGROUPINFO g ON g.Z_PK = s.ZGROUPINFO
     WHERE s.ZCONTACTJID = ? AND g.ZSTATE <> 0`,
    externalId,
  );
  return left !== undefined;
}

interface Sender {
  readonly session: WhatsAppSession;
  /** The person by their number where WhatsApp knows it by now, or its own id for them or a group. */
  readonly to: string;
}

/** Finds who to send to, or says why nothing may go there or could be seen to arrive. */
function findRecipient(session: WhatsAppSession, externalId: string): Sender | string {
  return readWhatsAppChats(session, (db) => {
    if (hasLeft(db, externalId)) return "not_in_channel";
    const people = readWhatsAppPeople(db, session);
    if (listKeptChatIds(db, people).has(externalId)) return "whatsapp_not_listed";
    const id = people.idOf(externalId.replace(/^dm:/, ""));
    return { session, to: describePhone(id) ?? id };
  });
}

/** Finds who to send as and to, or says why nothing can be sent to this conversation. */
function findSender({ accountId }: ChatOutboxMessage, externalId: string): Sender | string {
  try {
    const session = readWhatsAppSession();
    if (session?.accountId !== accountId) return "whatsapp_signed_out";
    return findRecipient(session, externalId);
  } catch {
    return "whatsapp_unreadable";
  }
}

/** The conversation as WhatsApp has it. */
interface SeenChat {
  readonly newest: ReadonlyArray<ParsedChatMessage>;
  /** Whether WhatsApp shows it, so that a message can be seen to arrive there. */
  readonly isInSight: boolean;
  /** The id it is listed under now. */
  readonly listedId?: string;
}

/** Reads the newest messages, or nothing while WhatsApp keeps its database to itself. */
async function lookInChat({
  store,
  externalId,
  session,
  driver,
}: OutgoingMessage): Promise<SeenChat | undefined> {
  try {
    const listedId = findListedChatId(store, session, externalId);
    if (listedId === undefined) return { newest: [], isInSight: false };
    const { messages: newest } = await driver.fetchMessages({ externalId: listedId });
    return { newest, isInSight: true, listedId };
  } catch {
    return undefined;
  }
}

function findSent(
  { outboxId }: OutgoingMessage,
  { newest }: SeenChat,
): OutboxDeliveryOutcome | undefined {
  const clientMessageId = buildChatClientMessageId("whatsapp", outboxId);
  const sent = newest.find((arrived) => arrived.clientMessageId === clientMessageId);
  if (sent === undefined) return undefined;
  const { externalId, createdAtMs: sentAtMs } = sent;
  return { status: "confirmed", providerRef: `whatsapp:${externalId}`, sentAtMs };
}

/** Leaves it to the person to look, because the message is nowhere that Airdust can. */
function askToLook({ store, outboxId }: OutgoingMessage): OutboxDeliveryOutcome {
  noteOutOfSight(store, outboxId);
  return { status: "uncertain", reason: LOOK_IN_WHATSAPP };
}

/**
 * Looks in WhatsApp's own database for the message, for a while or until it is settled. Finds
 * nothing only when the conversation was there to look in at the end.
 */
async function lookForMessage(
  message: OutgoingMessage,
  lookForMs: number,
): Promise<OutboxDeliveryOutcome | undefined> {
  const deadline = Date.now() + lookForMs;
  for (;;) {
    const chat = await lookInChat(message);
    const sent = chat && findSent(message, chat);
    if (sent !== undefined) return sent;
    if (!isBeingSent(message.store, message.outboxId)) return SETTLED;
    if (Date.now() >= deadline) {
      if (chat === undefined) return NOT_LOOKED;
      return chat.isInSight ? undefined : askToLook(message);
    }
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
}

/**
 * Looks for a message that WhatsApp may have already. When it once went where Airdust could not
 * look, nobody but the person can tell whether it arrived, so it may not be handed over again.
 */
async function findEarlier(
  message: OutgoingMessage,
  { payload }: ChatOutboxMessage,
): Promise<OutboxDeliveryOutcome | undefined> {
  const earlier = await lookForMessage(message, LOOK_AGAIN_MS);
  if (earlier !== undefined) return earlier;
  return wentOutOfSight(payload) ? askToLook(message) : undefined;
}

/** Hands a text to WhatsApp once, and waits until it is in the conversation. */
async function handOver(
  message: OutgoingMessage,
  { shortcutId, ...letter }: { readonly shortcutId: string } & WhatsAppLetter,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> {
  const chat = await lookInChat(message);
  if (chat === undefined) return refuse("whatsapp_unreadable");
  const earlier = findSent(message, chat);
  if (earlier !== undefined) return earlier;
  const refusal = findRefusal() ?? findRefusalThere(message, chat.listedId);
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  let isStarted: boolean | undefined;
  const start = () => {
    isStarted = rememberHandedOver(message.store, message.outboxId, {
      text: letter.text,
      inChat: chat.newest,
      isInSight: chat.isInSight,
    });
    return isStarted;
  };
  const hasWorked = await runSendShortcut(shortcutId, letter, start).catch(() => false);
  if (isStarted === undefined) return refuse("whatsapp_not_prepared");
  if (!isStarted) return SETTLED;
  const lookForMs = hasWorked ? LOOK_AFTER_SEND_MS : LOOK_AFTER_TROUBLE_MS;
  const sent = await lookForMessage(message, lookForMs);
  if (sent !== undefined) return sent;
  return { status: "uncertain", reason: hasWorked ? "not_seen" : "shortcut_failed" };
}

/**
 * Sends a message with WhatsApp's own Send Message action, through the shortcut the person added.
 * It counts as sent once WhatsApp has it in the conversation it was meant for. An error of the
 * shortcut says nothing about that, so without the message there it stays uncertain.
 */
export async function sendWhatsAppOutboxRow(
  store: StoreDb,
  row: ChatOutboxMessage,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> {
  const externalId = readExternalId(store, row);
  if (externalId === undefined) return refuse("channel_account_mismatch");
  const { body, written = readPlainText(body) } = readMessageText(row.payload);
  const text = toWhatsAppText(written);
  if (text.length === 0) return refuse("empty_message_body");
  const shortcutId = await findSendShortcut();
  if (shortcutId === undefined) return refuse("whatsapp_no_shortcut");
  if (!(await openWhatsAppHidden())) return refuse("whatsapp_closed");
  const sender = findSender(row, externalId);
  if (typeof sender === "string") return refuse(sender);
  const { session, to } = sender;
  const driver = createWhatsAppDriver(store, { session, startedOverAtMs: 0 });
  const message = { store, outboxId: row.id, externalId, session, driver };
  const wasHandedOver = row.payload["handedOver"] !== undefined;
  const earlier = wasHandedOver ? await findEarlier(message, row) : undefined;
  return earlier ?? handOver(message, { shortcutId, to, text }, findRefusal);
}
