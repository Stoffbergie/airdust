import { type MessageText, readWritten } from "../outbox/writtenContent.ts";
import {
  loadChatContainer,
  persistChatAttachments,
  persistStagedChatItem,
} from "./ChatCalendarMutations.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

interface QueuedChat extends MessageText {
  readonly itemId: string;
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly attachmentNames?: ReadonlyArray<string> | undefined;
}

function readQueuedChat(store: StoreDb, outboxId: string) {
  const row = sqlGet<{
    readonly state: string;
    readonly payload_json: string;
    readonly created_at: number;
  }>(store.db, `SELECT state, payload_json, created_at FROM outbox WHERE id = ?`, outboxId);
  const message = parseJsonSafe<QueuedChat | undefined>(row?.payload_json ?? "", undefined);
  if (row === undefined || message === undefined || !message.itemId.startsWith("msg-local-")) {
    throw new Error("This message is no longer in Airdust");
  }
  return { ...row, message };
}

/** Shows a queued message in its conversation, the way it is in the outbox now. */
export function showQueuedChatMessage(store: StoreDb, outboxId: string): void {
  const { state, created_at: now, message } = readQueuedChat(store, outboxId);
  const { itemId, channelId, parentId, body, written, attachmentNames } = message;
  const chat = loadChatContainer(store, channelId);
  const place = { itemId, channelId, accountId: chat.account_id, source: chat.source, now };
  store.deleteItem(itemId);
  persistStagedChatItem(store, {
    ...place,
    channelName: chat.name,
    parentId,
    text: { body, written: readWritten(written) },
    senderAddress: chat.address ?? chat.name,
    willSend: state === "pending_undo",
  });
  persistChatAttachments(store, {
    ...place,
    names: attachmentNames,
    threadId: parentId ?? channelId,
  });
}

/** Takes a queued message out of its conversation. */
export function hideQueuedChatMessage(store: StoreDb, outboxId: string): void {
  store.deleteItem(readQueuedChat(store, outboxId).message.itemId);
}
