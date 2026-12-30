// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import type { WindowAnswer, WindowTask } from "@airdust/shared/whatsappPage";

import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import type { OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { FileToSend } from "../../outbox/outgoingFiles.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { CANNOT_LOOK, LOOK_IN_WHATSAPP } from "../../store/chatDelivery.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatDriver } from "../chatDriver.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import { withOwnFolder } from "../macTool.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";
import { findListedChatId } from "./whatsappListing.ts";
import {
  findRefusalThere,
  forgetHandedOver,
  isBeingSent,
  noteOutOfSight,
  rememberHandedOver,
} from "./whatsappSent.ts";
import { runSendShortcut } from "./whatsappShortcut.ts";
import type { SendWay, ShortcutWay, WindowWay } from "./whatsappWays.ts";
import { FREE_INTERVAL_MS, FREE_WAIT_MS, isFreeLater, runInWindow } from "./whatsappWindow.ts";
import type { WindowChat } from "./whatsappWindowChat.ts";

const LOOK_INTERVAL_MS = 400;
const LOOK_AGAIN_MS = 5000;
const LOOK_AFTER_SEND_MS = 20_000;
const LOOK_AFTER_FILE_MS = 60_000;
const LOOK_AFTER_TROUBLE_MS = 10_000;

/** Photos and videos that WhatsApp shows in a chat. It takes any other as a document. */
const MEDIA_RE = /^(?:image\/(?:png|jpeg|gif|webp)|video\/(?:mp4|quicktime|3gpp))$/;

const MEDIA_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["mp4", "video/mp4"],
  ["mov", "video/quicktime"],
  ["3gp", "video/3gpp"],
]);

/** Goes by the name of a file when nobody knew its type. */
function withKnownType(file: FileToSend): FileToSend {
  if (file.mimeType !== "" && file.mimeType !== "application/octet-stream") return file;
  const ending = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  return { ...file, mimeType: MEDIA_TYPES.get(ending) ?? file.mimeType };
}

/** For a message that turned up in the conversation by itself, which settled it already. */
const SETTLED = { status: "uncertain", reason: "not_seen" } as const;
/** Why a message is not handed over again when an earlier try turns out to have arrived. */
const ARRIVED = "arrived";
/** While nobody can tell whether WhatsApp has it, so it may not be handed over again. */
const NOT_LOOKED: OutboxDeliveryOutcome = { status: "uncertain", reason: CANNOT_LOOK };

/** For a try that broke off halfway, so WhatsApp may have the message or not. */
const TROUBLE: WindowAnswer = { reason: "not_seen", mayBeSent: true };

/** One message for WhatsApp, and the conversation it is for. */
interface OutgoingMessage {
  readonly store: StoreDb;
  readonly outboxId: string;
  readonly externalId: string;
  readonly session: WhatsAppSession;
  readonly driver: ChatDriver;
  readonly text: string;
  /** Goes out by itself, without a text. */
  readonly file?: FileToSend | undefined;
  /** The message it answers. */
  readonly answersId?: string | undefined;
  /** Whether WhatsApp may have it already, from an earlier try. */
  readonly wasHandedOver: boolean;
  /** Whether that went where Airdust could not look for it. */
  readonly wentOutOfSight: boolean;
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
export async function findEarlier(
  message: OutgoingMessage,
): Promise<OutboxDeliveryOutcome | undefined> {
  const earlier = await lookForMessage(message, LOOK_AGAIN_MS);
  if (earlier !== undefined) return earlier;
  return message.wentOutOfSight ? askToLook(message) : undefined;
}

/** Has a file under its own name for as long as WhatsApp may read it. */
async function withNamedFile<T>(
  file: FileToSend | undefined,
  use: (path: string) => Promise<T>,
): Promise<T> {
  if (file === undefined) return use("");
  return withOwnFolder((folder) => {
    const path = NodePath.join(folder, NodePath.basename(file.name));
    NodeFS.writeFileSync(path, file.bytes, { mode: 0o600 });
    return use(path);
  });
}

function toTask(
  { file, answersId, text }: OutgoingMessage,
  path: string,
  mayBeLeft: boolean,
): WindowTask {
  if (file !== undefined) return { kind: "file", path, isMedia: MEDIA_RE.test(file.mimeType) };
  return { kind: "answer", messageId: answersId, text, mayBeLeft };
}

interface HandOverSteps {
  /** Finds out whether it may go to the chat as WhatsApp lists that now. */
  readonly findRefusal: (chat: SeenChat) => string | undefined;
  /** Called when everything is ready. Notes that WhatsApp is about to get it, and may say no. */
  readonly start: (chat: SeenChat) => boolean;
}

/** Finds out why a message whose turn has come may not go out, or notes that it does. */
function findStop(
  message: OutgoingMessage,
  chat: SeenChat | undefined,
  { findRefusal, start }: HandOverSteps,
): string | undefined {
  if (chat === undefined) return "error:whatsapp_unreadable";
  if (findSent(message, chat) !== undefined) return ARRIVED;
  return findRefusal(chat) ?? (start(chat) ? undefined : SETTLED.reason);
}

/** Whether the person can still send the file, or another one that looks the same to Airdust. */
function isPreviewLeft({ file }: OutgoingMessage, isLeft: boolean): boolean {
  return isLeft && file !== undefined;
}

/**
 * Waits a while when the person is using WhatsApp, so that nothing changes under their hands. Looks
 * each time its turn has come whether the message may still go out, and notes only then that
 * WhatsApp is about to get it. That note stays when the person can still send what was prepared.
 */
async function runWhenFree(
  message: OutgoingMessage,
  path: string,
  { describeChat, ...steps }: HandOverSteps & { describeChat: () => WindowChat },
): Promise<WindowAnswer & { readonly isStopped?: boolean }> {
  const deadline = Date.now() + FREE_WAIT_MS;
  let isLeft = false;
  let waitsFor: string | undefined;
  for (;;) {
    const stop: { reason?: string | undefined } = {};
    const task = toTask(message, path, message.wasHandedOver || isLeft);
    const answer = await runInWindow(async () => {
      const isTooLate = waitsFor !== undefined && Date.now() >= deadline;
      stop.reason = isTooLate ? waitsFor : findStop(message, await lookInChat(message), steps);
      return stop.reason === undefined ? describeChat() : undefined;
    }, task);
    if (stop.reason !== undefined) {
      return { reason: stop.reason, mayBeSent: false, isLeft, isStopped: true };
    }
    const { reason, mayBeSent } = answer;
    isLeft ||= answer.isLeft === true;
    if (reason === undefined) return { mayBeSent };
    waitsFor = `error:${reason}`;
    const canWait = isFreeLater(reason) && !isPreviewLeft(message, isLeft);
    if (mayBeSent || !canWait || Date.now() >= deadline) {
      return { reason: waitsFor, mayBeSent, isLeft };
    }
    if (!message.wasHandedOver && !isLeft) forgetHandedOver(message.store, message.outboxId);
    await NodeTimersPromises.setTimeout(FREE_INTERVAL_MS);
  }
}

async function sendByShortcut(
  { text }: OutgoingMessage,
  { shortcutId, to }: ShortcutWay,
  mayStart: () => boolean,
): Promise<WindowAnswer> {
  const hasWorked = await runSendShortcut(shortcutId, { to, text }, mayStart);
  return { mayBeSent: true, ...(!hasWorked && { reason: "shortcut_failed" }) };
}

/** Nobody can write in the chat, so no other way helps. */
const READ_ONLY = "error:whatsapp_read_only";

/** Sends a text by the shortcut after all, when WhatsApp certainly did not get it the other way. */
async function sendInWindow(
  message: OutgoingMessage,
  { describeChat, otherwise }: WindowWay,
  steps: HandOverSteps,
): Promise<WindowAnswer> {
  const { isStopped, ...answer } = await withNamedFile(message.file, (path) =>
    runWhenFree(message, path, { describeChat, ...steps }),
  );
  const isFinal = isStopped === true || answer.reason === READ_ONLY;
  const hasFailed = answer.reason !== undefined && !answer.mayBeSent && !isFinal;
  if (!hasFailed || otherwise === undefined) return answer;
  const stop = findStop(message, await lookInChat(message), steps);
  if (stop !== undefined) return { reason: stop, mayBeSent: false };
  return sendByShortcut(message, otherwise, () => isBeingSent(message.store, message.outboxId));
}

async function passOn(
  message: OutgoingMessage,
  way: SendWay,
  { chat, ...steps }: HandOverSteps & { readonly chat: SeenChat },
): Promise<WindowAnswer> {
  if ("describeChat" in way) return sendInWindow(message, way, steps);
  return sendByShortcut(message, way, () => steps.start(chat));
}

/**
 * Says what a message is that this try did not send. The person may still send what is left. A file
 * is not looked for then, as another one they send themselves would be taken for it.
 */
async function settleUnsent(
  message: OutgoingMessage,
  { reason, isLeft }: { readonly reason: string; readonly isLeft: boolean },
): Promise<OutboxDeliveryOutcome> {
  if (reason === ARRIVED) return (await lookForMessage(message, 0)) ?? SETTLED;
  if (isPreviewLeft(message, isLeft) || (!isLeft && !message.wasHandedOver)) {
    forgetHandedOver(message.store, message.outboxId);
  }
  return { status: isLeft ? "uncertain" : "failed", reason };
}

/** Finds out what became of a message that was given to WhatsApp. */
async function settle(
  message: OutgoingMessage,
  { reason, mayBeSent, isLeft = false }: WindowAnswer,
): Promise<OutboxDeliveryOutcome> {
  if (reason !== undefined && !mayBeSent) return settleUnsent(message, { reason, isLeft });
  const lookAfterMs = message.file === undefined ? LOOK_AFTER_SEND_MS : LOOK_AFTER_FILE_MS;
  const lookForMs = reason === undefined ? lookAfterMs : LOOK_AFTER_TROUBLE_MS;
  const sent = await lookForMessage(message, lookForMs);
  if (sent !== undefined) return sent;
  return { status: "uncertain", reason: reason ?? "not_seen" };
}

/**
 * Gives a message to WhatsApp once, and waits until it is in the conversation it was meant for.
 * Unless WhatsApp certainly did not get it, it stays uncertain without that.
 */
export async function handOver(
  given: OutgoingMessage,
  way: SendWay,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> {
  const message = { ...given, file: given.file && withKnownType(given.file) };
  const { store, outboxId } = message;
  const chat = await lookInChat(message);
  if (chat === undefined) return { status: "failed", reason: "error:whatsapp_unreadable" };
  const earlier = findSent(message, chat);
  if (earlier !== undefined) return earlier;
  const findAnyRefusal = ({ listedId }: SeenChat) =>
    findRefusal() ?? findRefusalThere(message, listedId);
  const refusal = findAnyRefusal(chat);
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  let isStarted: boolean | undefined;
  const start = ({ newest: inChat, isInSight }: SeenChat) => {
    isStarted = rememberHandedOver(store, outboxId, { ...message, inChat, isInSight });
    return isStarted;
  };
  const answer = await passOn(message, way, {
    chat,
    findRefusal: findAnyRefusal,
    start,
  }).catch(() => TROUBLE);
  if (isStarted === undefined && answer.mayBeSent) {
    return { status: "failed", reason: "error:whatsapp_not_prepared" };
  }
  return isStarted === false ? SETTLED : settle(message, answer);
}
