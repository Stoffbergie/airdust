import { readPlainText } from "@airdust/shared/writtenText";

import type { ChatOutboxMessage, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { splitChatMessage } from "../../outbox/splitChatMessage.ts";
import { readMessageText } from "../../outbox/writtenContent.ts";
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { openWhatsAppHidden } from "./whatsappApp.ts";
import { createWhatsAppDriver } from "./whatsappDriver.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";
import { findEarlier, handOver } from "./whatsappHandOver.ts";
import { findListedChatId, findWhatsAppChat } from "./whatsappListing.ts";
import { findSender } from "./whatsappRecipient.ts";
import { wentOutOfSight } from "./whatsappSent.ts";
import { findShortcut, pickWay } from "./whatsappWays.ts";
import type { PlaceInWhatsApp } from "./whatsappWindowChat.ts";
import { toWhatsAppText } from "./whatsappWritten.ts";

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

/** Finds the message that is answered: the one that was picked, or was chosen for its thread. */
function findAnswered(store: StoreDb, { payload }: ChatOutboxMessage) {
  const wantedId = [payload["answersId"], payload["quotesId"]].find((id) => typeof id === "string");
  if (wantedId === undefined) return { answersId: undefined, isGone: false };
  const answersId = sqlGet<{ readonly externalId: string }>(
    store.db,
    `SELECT external_id AS externalId FROM items WHERE id = ? AND container_id = ?`,
    wantedId,
    String(payload["channelId"]),
  )?.externalId;
  return { answersId, isGone: answersId === undefined };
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

/** Opens WhatsApp when this Mac has what the message needs, or says what is missing. */
async function prepare(
  { files = [] }: ChatOutboxMessage,
  { text, answersId }: { readonly text: string; readonly answersId: string | undefined },
): Promise<{ readonly shortcutId?: string | undefined } | string> {
  const found = await findShortcut({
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
  const text = readText(row);
  const found = await prepare(row, { text, answersId });
  if (typeof found === "string") return refuse(found);
  const sender = findSender(row, externalId);
  if (typeof sender === "string") return refuse(sender);
  const wasHandedOver = handedOver !== undefined;
  const refusal = wasHandedOver ? undefined : findRefusal();
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  const { session } = sender;
  const [file] = splitChatMessage(store, row).files ?? [];
  const driver = createWhatsAppDriver(store, { session, startedOverAtMs: 0 });
  const message = {
    store,
    outboxId: row.id,
    externalId,
    session,
    driver,
    text,
    file,
    answersId,
    wasHandedOver,
    wentOutOfSight: wentOutOfSight(row.payload),
  };
  const earlier = wasHandedOver ? await findEarlier(message) : undefined;
  if (earlier !== undefined) return earlier;
  const place = { ...findPlace(store, session, externalId), reachesId: answersId };
  const way = pickWay(sender, place, file === undefined ? found.shortcutId : undefined);
  return handOver(message, way, findRefusal);
}
