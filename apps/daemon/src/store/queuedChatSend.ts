import type { OutgoingFile } from "../outbox/outgoingFiles.ts";
import type { MessageText } from "../outbox/writtenContent.ts";
import type { MeetingAskDetails } from "./MeetingAskQuery.ts";
import {
  CHANGED_IN_OUTBOX,
  DISCARDED_BEFORE,
  IS_CHANGED_SQL,
  IS_DISCARDED_SQL,
} from "./outboxMarks.ts";
import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const ALREADY_SENT_ERROR =
  "An earlier version of this may have been sent already. This text is not sent yet";

const OUTCOME_ERRORS: Readonly<Record<"discarded" | "edited" | "replaced", string>> = {
  discarded: DISCARDED_BEFORE,
  edited: CHANGED_IN_OUTBOX,
  replaced: ALREADY_SENT_ERROR,
};

/** Throws the user-facing error when a retried chat draft cannot be sent as-is. */
export function unwrapQueuedChatOutcome<T extends { readonly outboxId: string }>(
  outcome: T | "discarded" | "edited" | "replaced",
): T {
  if (typeof outcome === "string") throw new Error(OUTCOME_ERRORS[outcome]);
  return outcome;
}

export interface QueuedChatRow {
  readonly itemId: string;
  readonly outboxId: string;
  readonly state: string;
  readonly body: string;
  readonly written: string | null;
  readonly fileIds: string | null;
  readonly channelId: string | null;
  readonly meetingAsk: string | null;
  readonly isChanged: number;
  readonly mayHaveBeenSent: number | null;
  readonly hasUploads: number;
}

export type QueuedChatMatch = QueuedChatRow | "discarded" | "edited" | "replaced" | "continue";

type CancelStagedChat = (
  store: StoreDb,
  options: { readonly outboxId: string },
) => { readonly cancelled: boolean; readonly mayHaveBeenSent?: boolean | undefined };

function forgetSendId(store: StoreDb, outboxId: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.sendIdDetached', 1) WHERE id = ?`,
    )
    .run(outboxId);
}

function hasUncertainUploads(queued: QueuedChatRow): boolean {
  if (queued.hasUploads !== 1) return false;
  if (queued.state === "confirmed" || queued.state === "cancelled") return false;
  return (
    queued.state === "uncertain" || queued.state === "dispatching" || queued.mayHaveBeenSent === 1
  );
}

function matchHeldChat(
  store: StoreDb,
  queued: QueuedChatRow,
  flags: { readonly isSame: boolean; readonly isShared: boolean },
  cancel: CancelStagedChat,
): QueuedChatMatch {
  if (queued.isChanged === 1) return flags.isSame ? queued : "edited";
  if (flags.isSame) {
    const result = cancel(store, queued);
    if (!result.cancelled && result.mayHaveBeenSent === true) return queued;
  } else if (hasUncertainUploads(queued)) {
    return "replaced";
  } else if (flags.isShared) {
    cancel(store, queued);
  }
  forgetSendId(store, queued.outboxId);
  return "continue";
}

function matchQueuedChat(
  store: StoreDb,
  queued: QueuedChatRow,
  flags: { readonly isSame: boolean; readonly isShared: boolean },
  cancel: CancelStagedChat,
): QueuedChatMatch {
  if (queued.state === "cancelled") {
    forgetSendId(store, queued.outboxId);
    return flags.isSame ? "discarded" : "continue";
  }
  if (queued.state === "staged_no_send" || queued.state === "failed") {
    return matchHeldChat(store, queued, flags, cancel);
  }
  if (flags.isSame) return queued;
  if (queued.state === "pending_undo") {
    if (queued.isChanged === 1) return "edited";
    if (queued.mayHaveBeenSent !== 1) {
      cancel(store, queued);
      return "continue";
    }
  }
  if (!hasUncertainUploads(queued)) forgetSendId(store, queued.outboxId);
  return "replaced";
}

/**
 * Finds what became of a chat message the app sends again because it did not hear back. A changed
 * draft replaces one that is still about to go out, and refuses once an earlier version may already
 * have been sent.
 */
export function findQueuedChatMessage(
  store: StoreDb,
  sendId: string,
  options: MessageText & {
    readonly channelId: string;
    readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
    readonly isShared?: boolean | undefined;
    readonly meetingAsk?: MeetingAskDetails | undefined;
  },
  cancel: CancelStagedChat,
): Exclude<QueuedChatMatch, "continue"> | undefined {
  const newestFirst = sqlAll<QueuedChatRow>(
    store.db,
    `SELECT op_id AS itemId, id AS outboxId, state, ${IS_CHANGED_SQL} AS isChanged,
       json_extract(payload_json, iif(${IS_CHANGED_SQL}, '$.firstText.body', '$.body')) AS body,
       json_extract(payload_json, iif(${IS_CHANGED_SQL}, '$.firstText.written', '$.written')) AS written,
       (SELECT group_concat(json_extract(value, '$.id'))
        FROM json_each(payload_json, '$.attachments')) AS fileIds,
       json_extract(payload_json, '$.channelId') AS channelId,
       json_extract(payload_json, '$.meetingAsk') AS meetingAsk,
       json_extract(payload_json, '$.mayHaveBeenSent') AS mayHaveBeenSent,
       coalesce(json_array_length(payload_json, '$.uploadedFileIds'), 0) > 0 AS hasUploads
     FROM outbox WHERE json_extract(payload_json, '$.sendId') = ?
       AND json_extract(payload_json, '$.sendIdDetached') IS NOT 1
       AND (state != 'cancelled' OR ${IS_DISCARDED_SQL})
       AND kind IN ('chat_message', 'chat_thread_reply')
     ORDER BY rowid DESC`,
    sendId,
  );
  const written = options.written === undefined ? null : JSON.stringify(options.written);
  const meetingAsk = options.meetingAsk === undefined ? null : JSON.stringify(options.meetingAsk);
  const fileIds = (options.attachments ?? []).map(({ id }) => id).join(",");
  for (const queued of newestFirst) {
    const isSame =
      queued.body === options.body &&
      queued.written === written &&
      (queued.fileIds ?? "") === fileIds &&
      queued.channelId === options.channelId &&
      queued.meetingAsk === meetingAsk;
    const match = matchQueuedChat(
      store,
      queued,
      { isSame, isShared: options.isShared === true },
      cancel,
    );
    if (match !== "continue") return match;
  }
  return undefined;
}
