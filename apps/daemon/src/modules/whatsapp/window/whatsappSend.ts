import { readPlainText } from "@airdust/shared/writing/writtenText";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import {
  listMessageParts,
  type MessagePart,
  splitChatMessage,
} from "../../outbox/chat/splitChatMessage.ts";
import type { ChatOutboxMessage, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { readMessageText } from "../../outbox/writtenContent.ts";
import { createWhatsAppDriver } from "../whatsappDriver.ts";
import type { WhatsAppSession } from "../whatsappFolder.ts";
import { findListedChatId, findWhatsAppChat } from "../whatsappListing.ts";
import { toWhatsAppText } from "../whatsappWritten.ts";
import { openWhatsAppHidden } from "./whatsappApp.ts";
import { findEarlier, handOver } from "./whatsappHandOver.ts";
import { findSender } from "./whatsappRecipient.ts";
import { wentOutOfSight } from "./whatsappSent.ts";
import { findSendMeans, pickWay, type SendMeans } from "./whatsappWays.ts";
import type { PlaceInWhatsApp } from "./whatsappWindowChat.ts";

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

/**
 * Finds the message that is answered: the one that was picked, or else the one that was chosen for
 * its thread, or the first of the thread when that is gone.
 */
function findAnswered(store: StoreDb, { payload }: ChatOutboxMessage) {
  const { channelId, answersId: pickedId, quotesId, parentId } = payload;
  const wantedIds = (pickedId === undefined ? [quotesId, parentId] : [pickedId]).filter(
    (id) => typeof id === "string",
  );
  const answersId = wantedIds
    .map((id) => findExternalMessageId(store, id, String(channelId)))
    .find((id) => id !== undefined);
  return { answersId, isGone: wantedIds.length > 0 && answersId === undefined };
}

function findExternalMessageId(
  store: StoreDb,
  itemId: string,
  channelId: string,
): string | undefined {
  return sqlGet<{ readonly externalId: string }>(
    store.db,
    `SELECT external_id AS externalId FROM items
     WHERE id = ? AND container_id = ? AND (flags_mask & ${String(DELETED_FLAG)}) = 0`,
    itemId,
    channelId,
  )?.externalId;
}

/** Finds the chat as WhatsApp lists it now, by the id it has there. */
function findPlace(store: StoreDb, session: WhatsAppSession, givenId: string): PlaceInWhatsApp {
  const externalId = findListedChatId(store, session, givenId) ?? givenId;
  return { externalId, known: findWhatsAppChat(store, session, externalId) };
}

function readText(row: ChatOutboxMessage): string {
  const { body, written = readPlainText(body) } = readMessageText(row.payload);
  return toWhatsAppText(written);
}

/** A message in WhatsApp holds words or one file. The words come first in an answer, for its quote. */
function listWhatsAppParts(row: ChatOutboxMessage, isAnswer: boolean): ReadonlyArray<MessagePart> {
  const parts = listMessageParts(row).flatMap(({ text, files }) => [
    ...(text.body.trim() === "" ? [] : [{ text, files: [] }]),
    ...files.map((file) => ({ text: { body: "" }, files: [file] })),
  ]);
  const words = isAnswer ? parts.find(({ files }) => files.length === 0) : undefined;
  return words === undefined ? parts : [words, ...parts.filter((part) => part !== words)];
}

/** Opens WhatsApp when this Mac has what the message needs, or says what is missing. */
async function prepare(
  { files = [] }: ChatOutboxMessage,
  { text, answersId }: { readonly text: string; readonly answersId: string | undefined },
): Promise<SendMeans | string> {
  const found = await findSendMeans({
    hasText: text.length > 0,
    hasFiles: files.length > 0,
    isAnswer: answersId !== undefined,
  });
  if (typeof found === "string") return found;
  return (await openWhatsAppHidden()) ? found : "whatsapp_closed";
}

/**
 * Gives a message to WhatsApp. It counts as sent once WhatsApp has it in the conversation it was
 * meant for. A message there holds one file, so several go out one after the other.
 */
export async function sendWhatsAppOutboxRow(
  store: StoreDb,
  row: ChatOutboxMessage,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> {
  const externalId = readExternalId(store, row);
  if (externalId === undefined) return refuse("channel_account_mismatch");
  const { handedOver } = row.payload;
  const { answersId, isGone } = findAnswered(store, row);
  if (isGone) return refuse("whatsapp_message_not_found");
  const found = await prepare(row, { text: readText(row), answersId });
  if (typeof found === "string") return refuse(found);
  const sender = findSender(row, externalId);
  if (typeof sender === "string") return refuse(sender);
  const wasHandedOver = handedOver !== undefined;
  const refusal = wasHandedOver ? undefined : findRefusal();
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  const { session } = sender;
  const kept = splitChatMessage(store, row, listWhatsAppParts(row, answersId !== undefined));
  const [file] = kept.files ?? [];
  const driver = createWhatsAppDriver(store, { session, startedOverAtMs: 0 });
  const message = {
    store,
    outboxId: row.id,
    externalId,
    session,
    driver,
    text: readText(kept),
    file,
    answersId,
    wasHandedOver,
    wentOutOfSight: wentOutOfSight(row.payload),
  };
  const earlier = wasHandedOver ? await findEarlier(message) : undefined;
  if (earlier !== undefined) return earlier;
  const place = { ...findPlace(store, session, externalId), reachesId: answersId };
  const isText = file === undefined;
  const isAnswer = answersId !== undefined;
  const way = pickWay(sender, place, { ...found, isText, isAnswer, wasHandedOver });
  return handOver(message, way, findRefusal);
}
