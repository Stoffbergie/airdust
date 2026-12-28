import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { chatDraftKey } from "./chatDelivery.ts";
import { parseSaved } from "./draftStorage.ts";
import { toSentText } from "./draftText.ts";
import { acceptText, readUnaccepted, type WaitingText } from "./sendReply.ts";
import type { StageChatMessageInput } from "./workspaceChatActions.ts";

/** Whether the daemon has a message, for when its answer to sending it did not arrive. */
export function isChatStored(message: StageChatMessageInput): Promise<boolean> {
  const { sendId, channelId, body, written, attachments } = message;
  return callDaemonRpc("chat.isStored", { sendId, channelId, body, written, attachments });
}

/**
 * Finds the texts of a chat box that were stored without the window knowing, so that they do not
 * stand beside their own message.
 */
export async function settleStoredTexts(channelId: string, parentId?: string): Promise<void> {
  const draftKey = chatDraftKey(channelId, parentId);
  const texts = parseSaved<ReadonlyArray<WaitingText>>(readUnaccepted(draftKey), []);
  const answers = await Promise.all(
    texts.map(async (text) => {
      const { id: sendId, attachments } = text;
      const message = { sendId, channelId, attachments, ...toSentText(text, "plain") };
      return { text, isStored: await isChatStored(message).catch(() => false) };
    }),
  );
  for (const { text, isStored } of answers) if (isStored) acceptText(draftKey, text);
}
