import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MeetingAskDetails } from "../../calendar/store/MeetingAskQuery.ts";
import type { OutgoingFile } from "../outgoingFiles.ts";
import type { MessageText } from "../writtenContent.ts";
import {
  CHANGED_IN_OUTBOX,
  DISCARDED_BEFORE,
  IS_CHANGED_SQL,
  IS_DISCARDED_SQL,
} from "./outboxMarks.ts";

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
  if (typeof outcome === "string") throw new KnownFailure(OUTCOME_ERRORS[outcome]);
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
  readonly answersId: string | null;
  readonly isChanged: number;
  /** Whether its other files were queued as messages of their own, so that they never go twice. */
  readonly isSplit: number;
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

/** Lets a new text go out by itself when the old one certainly did not, as the files went already. */
function matchSplitChat(
  store: StoreDb,
  queued: QueuedChatRow,
  flags: { readonly isSame: boolean; readonly isOnlyTextNew: boolean },
): QueuedChatMatch {
  if (flags.isSame) return queued;
  const isUnsent = queued.state === "staged_no_send" || queued.state === "failed";
  if (!isUnsent || queued.mayHaveBeenSent === 1 || !flags.isOnlyTextNew) return "replaced";
  forgetSendId(store, queued.outboxId);
  return "continue";
}

function matchQueuedChat(
  store: StoreDb,
  queued: QueuedChatRow,
  flags: {
    readonly isSame: boolean;
    readonly isOnlyTextNew: boolean;
    readonly isShared: boolean;
  },
  cancel: CancelStagedChat,
): QueuedChatMatch {
  if (queued.state === "cancelled") {
    forgetSendId(store, queued.outboxId);
    return flags.isSame ? "discarded" : "continue";
  }
  if (queued.isSplit === 1) return matchSplitChat(store, queued, flags);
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

type SentChatText = MessageText & {
  readonly channelId: string;
  readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
  readonly meetingAsk?: MeetingAskDetails | undefined;
  readonly answersId?: string | undefined;
};

/** Reads what was queued under a name, newest first, and whether it is this same message. */
function readQueuedUnder(store: StoreDb, sendId: string, sent: SentChatText) {
  const newestFirst = sqlAll<QueuedChatRow>(
    store.db,
    `SELECT op_id AS itemId, id AS outboxId, state, ${IS_CHANGED_SQL} AS isChanged,
       json_extract(payload_json, iif(${IS_CHANGED_SQL}, '$.firstText.body', '$.body')) AS body,
       json_extract(payload_json, iif(${IS_CHANGED_SQL}, '$.firstText.written', '$.written')) AS written,
       coalesce(json_extract(payload_json, '$.firstText.fileIds'),
         json_extract(payload_json, '$.allFileIds'),
         (SELECT group_concat(json_extract(value, '$.id'))
          FROM json_each(payload_json, '$.attachments'))) AS fileIds,
       json_extract(payload_json, '$.channelId') AS channelId,
       json_extract(payload_json, '$.meetingAsk') AS meetingAsk,
       coalesce(json_extract(payload_json, '$.askedAnswersId'),
         json_extract(payload_json, '$.answersId')) AS answersId,
       json_extract(payload_json, '$.mayHaveBeenSent') AS mayHaveBeenSent,
       json_extract(payload_json, '$.allFileIds') IS NOT NULL AS isSplit,
       coalesce(json_array_length(payload_json, '$.uploadedFileIds'), 0) > 0 AS hasUploads
     FROM outbox WHERE json_extract(payload_json, '$.sendId') = ?
       AND json_extract(payload_json, '$.sendIdDetached') IS NOT 1
       AND (state != 'cancelled' OR ${IS_DISCARDED_SQL})
       AND kind IN ('chat_message', 'chat_thread_reply')
     ORDER BY rowid DESC`,
    sendId,
  );
  const written = sent.written === undefined ? null : JSON.stringify(sent.written);
  const meetingAsk = sent.meetingAsk === undefined ? null : JSON.stringify(sent.meetingAsk);
  const fileIds = (sent.attachments ?? []).map(({ id }) => id).join(",");
  return newestFirst.map((queued) => {
    const hasSameFiles = (queued.fileIds ?? "") === fileIds && queued.channelId === sent.channelId;
    return {
      queued,
      isSame:
        hasSameFiles &&
        queued.body === sent.body &&
        queued.written === written &&
        queued.meetingAsk === meetingAsk &&
        queued.answersId === (sent.answersId ?? null),
      isOnlyTextNew: hasSameFiles && queued.body.trim() !== "" && sent.body.trim() !== "",
    };
  });
}

/** Lists the files that went out already, also as messages of their own. */
export function listSentFileIds(store: StoreDb, sendId: string | undefined): ReadonlySet<string> {
  if (sendId === undefined) return new Set();
  const rows = sqlAll<{ readonly fileId: string }>(
    store.db,
    `SELECT json_extract(att.value, '$.id') AS fileId
     FROM outbox o, json_each(o.payload_json, '$.attachments') att
     WHERE json_extract(o.payload_json, '$.sendId') = ?1
       AND json_extract(o.payload_json, '$.sendIdDetached') IS NOT 1
       AND o.state IN ('confirmed', 'dispatching', 'uncertain')
       AND o.kind IN ('chat_message', 'chat_thread_reply')
     UNION
     SELECT split.value FROM outbox o,
       json_each('["' || replace(o.payload_json ->> '$.allFileIds', ',', '","') || '"]') split
     WHERE json_extract(o.payload_json, '$.sendId') = ?1
       AND json_array_length(o.payload_json, '$.attachments') = 0`,
    sendId,
  );
  return new Set(rows.map((row) => row.fileId));
}

/** Whether a message is in the outbox or was sent from there. */
export function isChatMessageStored(store: StoreDb, sendId: string, sent: SentChatText): boolean {
  return readQueuedUnder(store, sendId, sent).some(
    ({ queued, isSame }) => isSame && queued.state !== "cancelled",
  );
}

/**
 * Finds what became of a chat message the app sends again because it did not hear back. A changed
 * draft replaces one that is still about to go out, and refuses once an earlier version may already
 * have been sent.
 */
export function findQueuedChatMessage(
  store: StoreDb,
  sendId: string,
  options: SentChatText & { readonly isShared?: boolean | undefined },
  cancel: CancelStagedChat,
): Exclude<QueuedChatMatch, "continue"> | undefined {
  for (const { queued, ...flags } of readQueuedUnder(store, sendId, options)) {
    const match = matchQueuedChat(
      store,
      queued,
      { ...flags, isShared: options.isShared === true },
      cancel,
    );
    if (match !== "continue") return match;
  }
  return undefined;
}
