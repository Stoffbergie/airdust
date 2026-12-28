import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { chatDraftKey } from "./chatDelivery.ts";
import { parseSaved } from "./draftStorage.ts";
import { toSentText } from "./draftText.ts";
import { acceptText, forgetAccepted, readUnaccepted, type WaitingText } from "./sendReply.ts";
import type { StageChatMessageInput } from "./workspaceChatActions.ts";

/** Whether the daemon has a message, for when its answer to sending it did not arrive. */
export function isChatStored(message: StageChatMessageInput): Promise<boolean> {
  const { sendId, channelId, answersId, body, written, attachments } = message;
  const params = { sendId, channelId, answersId, body, written, attachments };
  return callDaemonRpc("chat.isStored", params);
}

/** A conversation, and the thread that is open in it. */
interface ChatPlace {
  readonly channelId: string;
  readonly threadParentId: string | null;
}

function listBoxKeys({ channelId, threadParentId }: ChatPlace): ReadonlyArray<string> {
  const chatKey = chatDraftKey(channelId);
  return threadParentId === null ? [chatKey] : [chatKey, chatDraftKey(channelId, threadParentId)];
}

/** Lets go of the texts that are in what was loaded, asked for at this time. */
export function forgetLoadedTexts(place: ChatPlace, askedAtMs: number): void {
  for (const boxKey of listBoxKeys(place)) forgetAccepted(boxKey, askedAtMs);
}

async function settleBox(channelId: string, boxKey: string): Promise<void> {
  const texts = parseSaved<ReadonlyArray<WaitingText>>(readUnaccepted(boxKey), []);
  const answers = await Promise.all(
    texts.map(async (text) => {
      const { id: sendId, attachments, answered } = text;
      const answersId = answered?.messageId;
      const place = { sendId, channelId, answersId, attachments };
      const message = { ...place, ...toSentText(text, "plain") };
      return { text, isStored: await isChatStored(message).catch(() => false) };
    }),
  );
  for (const { text, isStored } of answers) if (isStored) acceptText(boxKey, text);
}

/**
 * Finds the texts that were stored without the window knowing, so that they do not stand beside
 * their own message.
 */
export async function settleStoredTexts(place: ChatPlace): Promise<void> {
  await Promise.all(listBoxKeys(place).map((boxKey) => settleBox(place.channelId, boxKey)));
}
