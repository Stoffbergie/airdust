// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { DRAFT_EVENT_KINDS_SQL } from "../../../calendar/store/meetingPayload.ts";
import { setInboxItemState } from "../../../inbox/store/InboxMutations.ts";
import { takeBackParts } from "../../../outbox/chat/partsBehind.ts";

interface DraftApproval {
  readonly id: string;
  readonly state: string;
  readonly held_as: string | null;
  /** What was made in the calendar for it already. */
  readonly made: string | null;
}

function readDraftApprovals(store: StoreDb, inboxId: string): Array<DraftApproval> {
  return sqlAll(
    store.db,
    `SELECT id, state, json_extract(payload_json, '$.heldAs') AS held_as,
       json_extract(payload_json, '$.made') AS made FROM outbox
     WHERE kind IN ('agent_draft_approve', 'chat_message', 'chat_thread_reply',
         ${DRAFT_EVENT_KINDS_SQL})
       AND json_extract(payload_json, '$.inboxId') = ?`,
    inboxId,
  );
}

/** An event that is in the calendar already counts as sent, so that it is never made twice. */
function isUnsent(approval: DraftApproval): boolean {
  if (approval.made !== null) return false;
  if (approval.state === "failed") return true;
  return approval.state === "cancelled" && approval.held_as !== "uncertain";
}

/** Takes the message of a draft for a chat out of that chat, where it showed as on its way. */
function hideChatMessage(store: StoreDb, outboxId: string): void {
  const row = sqlGet<{ readonly itemId: string }>(
    store.db,
    `SELECT op_id AS itemId FROM outbox WHERE id = ? AND op_id LIKE 'msg-local-%'`,
    outboxId,
  );
  if (row !== undefined) store.deleteItem(row.itemId);
}

function takeBackMail(store: StoreDb, outboxId: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', updated_at = ?,
         payload_json = json_remove(payload_json, '$.heldAs')
       WHERE id = ?`,
    )
    .run(Date.now(), outboxId);
  hideChatMessage(store, outboxId);
  takeBackParts(store, outboxId);
}

/**
 * Takes the unsent mail of a draft out of the outbox for good, so that only a new approval sends
 * it. Returns false, and changes nothing, when some of it went out or still may.
 */
export function takeBackUnsentMail(store: StoreDb, inboxId: string): boolean {
  const approvals = readDraftApprovals(store, inboxId);
  if (!approvals.every(isUnsent)) return false;
  for (const approval of approvals) takeBackMail(store, approval.id);
  return true;
}

/**
 * Has an approved draft wait for approval again. Returns false, and changes nothing, when its mail
 * went out or still may.
 */
export function reopenUnsentDraft(store: StoreDb, inboxId: string): boolean {
  if (!takeBackUnsentMail(store, inboxId)) return false;
  store.db
    .prepare(
      `UPDATE drafts SET state = 'pending_review', updated_at = ?
       WHERE inbox_id = ? AND state = 'approved'`,
    )
    .run(Date.now(), inboxId);
  return true;
}

/**
 * Has the draft of a message that was taken out of the outbox wait in the inbox again, and returns
 * its id there. Returns nothing when it had no draft, or when some of it went out or still may.
 */
export function returnToDraft(
  store: StoreDb,
  { draftId, inboxId }: Readonly<Record<string, unknown>>,
): string | undefined {
  if (typeof draftId !== "string" || typeof inboxId !== "string") return undefined;
  if (!reopenUnsentDraft(store, inboxId)) return undefined;
  setInboxItemState(store, { id: inboxId, state: "open" });
  return inboxId;
}

/**
 * Takes the held mail of a draft out of the outbox and has the draft wait in the inbox to be
 * changed, also when that mail may have been sent. It stays held when the draft cannot wait again.
 */
export function reopenDraftToEdit(store: StoreDb, inboxId: string, outboxId: string): void {
  store.transaction(() => {
    takeBackMail(store, outboxId);
    const previous = setInboxItemState(store, { id: inboxId, state: "open" });
    if (previous === undefined) throw new KnownFailure("That item is no longer in Airdust");
    if (!reopenUnsentDraft(store, inboxId)) {
      throw new KnownFailure(
        "This draft was approved before. Look in Unsent and in Sent for its mail",
      );
    }
  });
}

/** Stops the mail of an approved draft that has not gone out yet and lets the draft wait again. */
export function withdrawApprovedDraft(store: StoreDb, inboxId: string): void {
  for (const approval of readDraftApprovals(store, inboxId)) {
    if (approval.state === "dispatching")
      throw new KnownFailure("That message is already being sent");
    store.cancelOutboxEntry(approval.id);
  }
  reopenUnsentDraft(store, inboxId);
}
