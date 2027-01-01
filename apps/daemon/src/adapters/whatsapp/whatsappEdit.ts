// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import type { WrittenText } from "@airdust/contracts";

import type { StoredChatBlock } from "../../store/chatQuotes.ts";
import { ChatBodyBuilder } from "../chatBody.ts";
import type { OpenedChatMessage } from "../chatDriver.ts";
import { listEditableTexts } from "../chatEditableText.ts";
import { ChatEditRefusal, refuseLossyEdit } from "../chatEditRefusal.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import { openWhatsAppHidden } from "./whatsappApp.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";
import { appendWhatsAppText } from "./whatsappText.ts";
import { canTypeOutOfSight, hasWindowAccess } from "./whatsappWindow.ts";
import { refuse, runOnceFree } from "./whatsappWindowChanges.ts";
import { describeWindowChat, type PlaceInWhatsApp, readPlace } from "./whatsappWindowChat.ts";
import { toWhatsAppText } from "./whatsappWritten.ts";

/** WhatsApp takes a change for a quarter of an hour. */
const CHANGEABLE_MS = 15 * 60_000;
const LOOK_INTERVAL_MS = 200;
const LOOK_FOR_MS = 8000;

/** The newest message of a chat, and whether it may still be changed when its turn has come. */
interface OwnNewest {
  readonly session: WhatsAppSession;
  readonly place: PlaceInWhatsApp;
  readonly messageId: string;
  readonly mayChange: () => boolean;
}

function parseBlocks(text: string): ParsedChatMessage["blocks"] {
  const body = new ChatBodyBuilder();
  appendWhatsAppText(body, text, new Map());
  return body.build();
}

/** Leaves out the message it answers, which a change keeps. */
function listOwnBlocks({ blocks }: ParsedChatMessage): ReadonlyArray<StoredChatBlock> {
  const stored: ReadonlyArray<StoredChatBlock> = blocks;
  return stored.filter(({ quotedExternalId }) => quotedExternalId === undefined);
}

/** Reads the text of a message to edit, or nothing when it would not come out the same. */
function toEditable(message: ParsedChatMessage): OpenedChatMessage["text"] | undefined {
  const own = listOwnBlocks(message);
  const written = listEditableTexts(own).find(
    (text) => JSON.stringify(parseBlocks(toWhatsAppText(text))) === JSON.stringify(own),
  );
  return written && { written, answeredCount: message.blocks.length - own.length };
}

function findMessage({ session, place, messageId }: OwnNewest): ParsedChatMessage {
  const newest = readPlace(session, place).at(-1);
  if (newest?.externalId !== messageId) throw refuse("whatsapp_not_newest");
  return newest;
}

/** Reads the message as WhatsApp has it now, or nothing while that cannot be read. */
function readStored({ session, place, messageId }: OwnNewest): ParsedChatMessage | undefined {
  try {
    return readPlace(session, place).find(({ externalId }) => externalId === messageId);
  } catch {
    return undefined;
  }
}

/** Waits until WhatsApp has stored the new text, as it can also refuse it after that was sent. */
async function waitForText(message: OwnNewest, text: string): Promise<ParsedChatMessage> {
  const wanted = JSON.stringify(parseBlocks(text));
  const deadline = Date.now() + LOOK_FOR_MS;
  for (;;) {
    const stored = readStored(message);
    if (stored !== undefined && JSON.stringify(listOwnBlocks(stored)) === wanted) return stored;
    if (Date.now() >= deadline) throw refuse("whatsapp_not_taken");
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
}

async function changeText(message: OwnNewest, written: WrittenText): Promise<ParsedChatMessage> {
  const { session, place, messageId, mayChange } = message;
  if (!(await hasWindowAccess())) throw refuse("whatsapp_no_access");
  if (!(await openWhatsAppHidden())) throw refuse("whatsapp_closed");
  if (!(await canTypeOutOfSight())) throw refuseLossyEdit("WhatsApp");
  const text = toWhatsAppText(written);
  const { reason, mayBeSent, isLeft } = await runOnceFree(
    () => (mayChange() ? describeWindowChat(session, place) : undefined),
    { kind: "change", messageId, text },
  );
  if (isLeft === true) throw refuse("whatsapp_left");
  if (reason !== undefined && !mayBeSent) throw refuse(reason);
  return waitForText(message, text);
}

/** Reads the newest message of a chat to edit it, as WhatsApp changes only that one by a key. */
export function openWhatsAppMessage(message: OwnNewest): OpenedChatMessage {
  const found = findMessage(message);
  if (Date.now() - found.createdAtMs > CHANGEABLE_MS) {
    throw new ChatEditRefusal({ message: "WhatsApp only changes a message for 15 minutes." });
  }
  const text = found.files.length === 0 ? toEditable(found) : undefined;
  if (text === undefined) throw refuseLossyEdit("WhatsApp");
  return { text, send: (written) => changeText(message, written) };
}
