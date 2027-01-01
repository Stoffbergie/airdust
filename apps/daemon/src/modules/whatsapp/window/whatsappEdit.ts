// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { ChatBodyBuilder } from "../../chat/messages/chatBody.ts";
import { listEditableTexts } from "../../chat/messages/chatEditableText.ts";
import { ChatEditRefusal, refuseLossyEdit } from "../../chat/messages/chatEditRefusal.ts";
import type { ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import type { StoredChatBlock } from "../../chat/store/messages/chatQuotes.ts";
import type { OpenedChatMessage } from "../../chat/sync/chatDriver.ts";
import type { WhatsAppSession } from "../whatsappFolder.ts";
import { appendWhatsAppText } from "../whatsappText.ts";
import { toWhatsAppText } from "../whatsappWritten.ts";
import { openWhatsAppHidden } from "./whatsappApp.ts";
import { canTypeOutOfSight, hasWindowAccess } from "./whatsappWindow.ts";
import { refuse, runOnceFree } from "./whatsappWindowChanges.ts";
import {
  describeWindowChat,
  type PlaceInWhatsApp,
  readPlace,
  type WindowChat,
} from "./whatsappWindowChat.ts";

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

/** Waits until WhatsApp has stored the new text. Finds nothing when that takes too long. */
async function waitForText(
  message: OwnNewest,
  text: string,
): Promise<ParsedChatMessage | undefined> {
  const wanted = JSON.stringify(parseBlocks(text));
  const deadline = Date.now() + LOOK_FOR_MS;
  for (;;) {
    const stored = readStored(message);
    if (stored !== undefined && JSON.stringify(listOwnBlocks(stored)) === wanted) return stored;
    if (Date.now() >= deadline) return undefined;
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
}

/** Describes the chat while the message is still the newest and says what it did when opened. */
function describeUnchanged(message: OwnNewest, opened: ParsedChatMessage): WindowChat {
  if (!message.mayChange()) throw refuse("stopped");
  const now = findMessage(message);
  if (JSON.stringify(listOwnBlocks(now)) !== JSON.stringify(listOwnBlocks(opened))) {
    throw new ChatEditRefusal({ message: "It was changed somewhere else." });
  }
  return describeWindowChat(message.session, message.place);
}

/** Changes the text. Finds nothing when WhatsApp took it and does not show it yet. */
async function changeText(
  message: OwnNewest,
  opened: ParsedChatMessage,
  texts: { readonly original: string; readonly text: string },
): Promise<ParsedChatMessage | undefined> {
  if (!(await hasWindowAccess())) throw refuse("whatsapp_no_access");
  if (!(await openWhatsAppHidden())) throw refuse("whatsapp_closed");
  if (!(await canTypeOutOfSight())) throw refuseLossyEdit("WhatsApp");
  const stop: { error?: unknown } = {};
  const describeChat = () => {
    try {
      return describeUnchanged(message, opened);
    } catch (error) {
      stop.error = error;
      return undefined;
    }
  };
  const { messageId } = message;
  const answer = await runOnceFree(describeChat, { kind: "change", messageId, ...texts });
  if (stop.error !== undefined) throw stop.error;
  const { reason, mayBeSent, isLeft } = answer;
  if (isLeft === true) throw refuse("whatsapp_left");
  if (reason !== undefined && !mayBeSent) throw refuse(reason);
  const stored = await waitForText(message, texts.text);
  if (stored === undefined && reason !== undefined) throw refuse(reason);
  return stored;
}

/** Reads the newest message of a chat to edit it, as WhatsApp changes only that one by a key. */
export function openWhatsAppMessage(message: OwnNewest): OpenedChatMessage {
  const found = findMessage(message);
  if (Date.now() - found.createdAtMs > CHANGEABLE_MS) {
    throw new ChatEditRefusal({ message: "WhatsApp only changes a message for 15 minutes." });
  }
  const text = found.files.length === 0 ? toEditable(found) : undefined;
  if (text === undefined) throw refuseLossyEdit("WhatsApp");
  const original = toWhatsAppText(text.written);
  return {
    text,
    send: (written) => changeText(message, found, { original, text: toWhatsAppText(written) }),
  };
}
