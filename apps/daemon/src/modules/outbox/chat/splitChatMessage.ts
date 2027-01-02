// @effect-diagnostics nodeBuiltinImport:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { splitAtPictures, toPlainText } from "@airdust/shared/writing/writtenText";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ChatOutboxMessage } from "../outboxPolicy.ts";
import type { FileToSend, OutgoingFile } from "../outgoingFiles.ts";
import { showQueuedChatMessage } from "../store/queuedChatMessage.ts";
import { type MessageText, readMessageText } from "../writtenContent.ts";

/** What goes out as one message. Its words are empty for files alone. */
export interface MessagePart {
  readonly text: MessageText;
  readonly files: ReadonlyArray<FileToSend>;
}

function toStored({ bytes: _, ...file }: FileToSend): OutgoingFile {
  return file;
}

/** Splits a message where words follow a picture. The files without a place in it come last. */
export function listMessageParts({
  payload,
  files = [],
}: ChatOutboxMessage): ReadonlyArray<MessagePart> {
  const { body, written } = readMessageText(payload);
  if (written === undefined) return [{ text: { body }, files }];
  const parts = splitAtPictures(written);
  const placedIds = new Set(parts.flatMap(({ fileIds }) => fileIds));
  const unplaced = files.filter(({ id }) => !placedIds.has(id));
  return parts
    .map((part, index) => ({
      text: { body: toPlainText(part.written), written: part.written },
      files: [
        ...part.fileIds.flatMap((fileId) => files.find(({ id }) => id === fileId) ?? []),
        ...(index === parts.length - 1 ? unplaced : []),
      ],
    }))
    .filter(({ text, files: own }) => text.body.trim() !== "" || own.length > 0);
}

/** How far apart the parts of a message are stored, which leaves room for more between two. */
const PLACE_MS = 100;

/** Where a message stands among the parts of the one it was written in. The first has no place. */
function readPlace({ payload }: ChatOutboxMessage): number {
  return typeof payload["place"] === "number" ? payload["place"] : 0;
}

/** How far it is to the next part of the same message, for a part that is split once more. */
function readRoomBehind(store: StoreDb, row: ChatOutboxMessage): number {
  const place = readPlace(row);
  const next = sqlGet<{ readonly place: number | null }>(
    store.db,
    `SELECT min(payload_json ->> '$.place') AS place FROM outbox
     WHERE payload_json ->> '$.partOf' = ? AND payload_json ->> '$.place' > ?`,
    String(row.payload.partOf ?? row.id),
    place,
  )?.place;
  return typeof next === "number" ? next - place : 1;
}

/**
 * Queues a part as a message of its own, right behind the one it was written with. It waits there
 * until the parts before it went out. When one of those is taken out, it waits for the person.
 */
function stagePart(
  store: StoreDb,
  row: ChatOutboxMessage,
  { text, files, place }: MessagePart & { readonly place: number },
): void {
  const ownPlace = readPlace(row);
  const itemId = `msg-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const { channelId, parentId, answersId, quotesId } = row.payload;
  const isAnswer = text.body.trim() !== "";
  const { id } = store.stageOutboxAction({
    opId: itemId,
    accountId: row.accountId,
    accountAddress: row.accountAddress,
    kind: row.kind,
    summary: `Send ${files[0]?.name ?? "more text"}`,
    payload: {
      itemId,
      sendId: itemId,
      partOf: row.payload.partOf ?? row.id,
      place,
      channelId,
      ...text,
      ...(isAnswer && { parentId, answersId, quotesId }),
      attachments: files.map(toStored),
    },
  });
  store.db
    .prepare(
      `UPDATE outbox SET created_at = ? + (SELECT created_at FROM outbox WHERE id = ?) WHERE id = ?`,
    )
    .run(Math.round((place - ownPlace) * PLACE_MS), row.id, id);
  showQueuedChatMessage(store, id);
}

/**
 * Keeps the first part of a claimed message, and queues every other one as a message of its own.
 * The message remembers what it was written with, so that the same draft is not sent twice when the
 * app sends it again.
 */
export function splitChatMessage(
  store: StoreDb,
  row: ChatOutboxMessage,
  [kept, ...others]: ReadonlyArray<MessagePart>,
): ChatOutboxMessage {
  const isWhole = others.length === 0 && kept?.text.written === undefined;
  if (kept === undefined || isWhole) return row;
  const { body, written } = kept.text;
  const attachments = kept.files.map(toStored);
  if (others.length > 0) {
    store.transaction(() => {
      const ownPlace = readPlace(row);
      const step = readRoomBehind(store, row) / (others.length + 1);
      others.forEach((part, index) => {
        stagePart(store, row, { ...part, place: ownPlace + (index + 1) * step });
      });
      store.db
        .prepare(
          `UPDATE outbox SET payload_json = json_patch(
             json_set(
               json_insert(payload_json, '$.firstText', json_object(
                 'body', json_extract(payload_json, '$.body'),
                 'written', json_extract(payload_json, '$.written'))),
               '$.allFileIds', ?),
             json_object('body', ?, 'written', json(?), 'attachments', json(?)))
           WHERE id = ?`,
        )
        .run(
          (row.files ?? []).map(({ id }) => id).join(","),
          body,
          JSON.stringify(written ?? null),
          JSON.stringify(attachments),
          row.id,
        );
      showQueuedChatMessage(store, row.id);
    });
  }
  return {
    ...row,
    files: kept.files.length === 0 ? undefined : kept.files,
    payload: { ...row.payload, body, written, attachments },
  };
}
