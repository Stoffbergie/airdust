// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { refreshOpenedChat, refreshOpenedThread } from "../../chat/reading/chatReading.ts";
import { parseOutgoingFiles, requireOutgoingFiles } from "../outgoingFiles.ts";
import { stageChatMessage } from "../store/ChatCalendarMutations.ts";
import { leaveOutQuote } from "../store/queuedChatMessage.ts";
import { isChatMessageStored } from "../store/queuedChatSend.ts";
import { IS_LOOKING_SQL, SENT_AGAIN_SQL, SENT_BY_PERSON_SQL } from "../waitReasons.ts";
import { readMessageText } from "../writtenContent.ts";

const HELD_CHAT_FILTER = `(state IN ('staged_no_send', 'failed', 'uncertain') OR ${IS_LOOKING_SQL})
  AND kind IN ('chat_message', 'chat_thread_reply')`;

interface ChatOutboxRow {
  readonly state: string;
  readonly is_held: number;
  readonly payload_json: string;
  readonly created_at: number;
}

function readOutboxRow(store: StoreDb, outboxId: string): ChatOutboxRow | undefined {
  return sqlGet<ChatOutboxRow>(
    store.db,
    `SELECT state, (${HELD_CHAT_FILTER}) AS is_held, payload_json, created_at
     FROM outbox WHERE id = ?`,
    outboxId,
  );
}

/** Looks for the message in Teams or Slack, and fails when that does not reach back to its send. */
async function checkWhetherItArrived(store: StoreDb, held: ChatOutboxRow): Promise<void> {
  const payload = parseJsonSafe<Record<string, unknown>>(held.payload_json, {});
  const channelId = String(payload["channelId"]);
  const { parentId } = payload;
  const look =
    typeof parentId === "string"
      ? refreshOpenedThread(store, channelId, parentId)
      : refreshOpenedChat(store, channelId);
  const checkedFromMs = await look.then(
    (refresh) => refresh.completeFromMs,
    () => Number.POSITIVE_INFINITY,
  );
  const originalAt =
    typeof payload["originalCreatedAt"] === "number"
      ? payload["originalCreatedAt"]
      : held.created_at;
  if (checkedFromMs > originalAt) {
    throw new KnownFailure(
      "Airdust cannot check yet whether this message arrived. Try again later.",
    );
  }
}

/** Queues a chat message that was held back or failed, unless it turns out to have moved on. */
export async function sendHeldChat(
  store: StoreDb,
  outboxId: string,
  { withoutQuote = false }: { readonly withoutQuote?: boolean | undefined } = {},
): Promise<{ readonly state: string; readonly isShared?: boolean }> {
  if (!store.allowSend) throw new KnownFailure("Turn on sending first");
  const held = readOutboxRow(store, outboxId);
  if (held?.is_held !== 1)
    throw new KnownFailure("This message is already being sent or has been sent");
  const payload = parseJsonSafe<Record<string, unknown>>(held.payload_json, {});
  const shared = payload["isShared"] === true ? { isShared: true as const } : {};
  if (held.state === "uncertain") {
    await checkWhetherItArrived(store, held);
    const state = readOutboxRow(store, outboxId)?.state ?? "cancelled";
    if (state !== "uncertain") return { state, ...shared };
    if (!store.allowSend) throw new KnownFailure("Turn on sending first");
  }
  const marked =
    held.state === "uncertain"
      ? `json_insert(${SENT_AGAIN_SQL}, '$.originalCreatedAt', created_at)`
      : SENT_BY_PERSON_SQL;
  const now = Date.now();
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, send_at = NULL,
           created_at = ?, updated_at = ?,
           payload_json = ${marked}
         WHERE id = ? AND ${HELD_CHAT_FILTER}`,
      )
      .run(now, now, outboxId);
    store.db
      .prepare(`UPDATE items SET created_at = ?, flags_mask = flags_mask & ~64
         WHERE id = (SELECT op_id FROM outbox WHERE id = ?)`)
      .run(now, outboxId);
    if (withoutQuote) leaveOutQuote(store, outboxId);
  });
  store.bumpRevision();
  return { state: "pending_undo", ...shared };
}

function readAnswersId({ answersId }: Record<string, unknown>): string | undefined {
  return typeof answersId === "string" ? answersId : undefined;
}

/** Stages a chat message or thread reply with its validated outgoing attachments. */
export function stageChatOutboxMessage(
  store: StoreDb,
  dataDir: string,
  input: {
    readonly sendId?: string | undefined;
    readonly channelId: string;
    readonly parentId?: string | undefined;
    readonly params: Record<string, unknown>;
  },
) {
  return stageChatMessage(store, {
    sendId: input.sendId,
    channelId: input.channelId,
    parentId: input.parentId,
    answersId: readAnswersId(input.params),
    ...readMessageText(input.params),
    isShared: input.params["isShared"] === true ? true : undefined,
    keepSeparate: input.params["keepSeparate"] === true ? true : undefined,
    attachments: parseOutgoingFiles(input.params["attachments"]),
    verifyAttachments: (sentIds) => {
      const raw = input.params["attachments"];
      const filtered = Array.isArray(raw)
        ? raw.filter((item: { readonly id?: unknown } | null) => !sentIds.has(String(item?.id)))
        : raw;
      return requireOutgoingFiles(dataDir, filtered);
    },
  });
}

/** Whether a chat message was staged, asked with what it was staged with. */
export function isChatOutboxMessageStored(
  store: StoreDb,
  params: Record<string, unknown>,
): boolean {
  const { sendId, channelId } = params;
  if (typeof sendId !== "string" || typeof channelId !== "string") return false;
  return isChatMessageStored(store, sendId, {
    channelId,
    answersId: readAnswersId(params),
    attachments: parseOutgoingFiles(params["attachments"]),
    ...readMessageText(params),
  });
}
