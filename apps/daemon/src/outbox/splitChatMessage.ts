// @effect-diagnostics nodeBuiltinImport:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { showQueuedChatMessage } from "../store/queuedChatMessage.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatOutboxMessage } from "./outboxPolicy.ts";
import type { FileToSend, OutgoingFile } from "./outgoingFiles.ts";

function toStored({ bytes: _, ...file }: FileToSend): OutgoingFile {
  return file;
}

/** Queues a file as a message of its own, right behind the one it was written with. */
function stageFile(
  store: StoreDb,
  row: ChatOutboxMessage,
  { file, place }: { readonly file: FileToSend; readonly place: number },
): void {
  const itemId = `msg-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const { channelId } = row.payload;
  const { id } = store.stageOutboxAction({
    opId: itemId,
    accountId: row.accountId,
    accountAddress: row.accountAddress,
    kind: row.kind,
    summary: `Send ${file.name}`,
    payload: { itemId, channelId, body: "", attachments: [toStored(file)] },
  });
  store.db
    .prepare(
      `UPDATE outbox SET created_at = ? + (SELECT created_at FROM outbox WHERE id = ?) WHERE id = ?`,
    )
    .run(place, row.id, id);
  showQueuedChatMessage(store, id);
}

/**
 * Keeps the text of a claimed message, or its first file when it has none, and queues every other
 * file as a message of its own. The message remembers what it was written with, so that the same
 * draft is not sent twice when the app sends it again.
 */
export function splitChatMessage(store: StoreDb, row: ChatOutboxMessage): ChatOutboxMessage {
  const { files = [] } = row;
  const { body } = row.payload;
  const hasText = typeof body === "string" && body.trim() !== "";
  const kept = hasText ? [] : files.slice(0, 1);
  const others = files.slice(kept.length);
  if (others.length === 0) return row;
  const attachments = kept.map(toStored);
  store.transaction(() => {
    others.forEach((file, index) => stageFile(store, row, { file, place: index + 1 }));
    store.db
      .prepare(
        `UPDATE outbox SET payload_json = json_set(
           json_insert(payload_json, '$.firstText', json_object(
             'body', json_extract(payload_json, '$.body'),
             'written', json_extract(payload_json, '$.written'))),
           '$.allFileIds', ?, '$.attachments', json(?))
         WHERE id = ?`,
      )
      .run(files.map(({ id }) => id).join(","), JSON.stringify(attachments), row.id);
    showQueuedChatMessage(store, row.id);
  });
  return { ...row, files: kept, payload: { ...row.payload, attachments } };
}
