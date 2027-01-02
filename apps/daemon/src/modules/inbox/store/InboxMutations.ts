// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { InboxBefore, InboxPlace } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import {
  formatMailAddresses,
  type MailAddress,
  requireMailAddresses,
} from "@airdust/shared/mail/mailAddresses";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MeetingAskDetails } from "../../calendar/store/MeetingAskQuery.ts";
import { CHAT_INBOX_PREFIX, storeMissingChatRow } from "../../chat/store/list/chatsWithoutRow.ts";
import { FLAGGED_CHAT_FLAG } from "../../chat/store/list/shownInChannel.ts";
import type { SignedMail } from "../../outbox/mail/mailSignature.ts";
import type { OutgoingFile } from "../../outbox/outgoingFiles.ts";
import type { MessageText } from "../../outbox/writtenContent.ts";
import { readInboxBefore } from "./InboxBeforeStore.ts";

/**
 * Moves an inbox item and returns how it was, or undefined when Airdust has no such item. What is
 * flagged by then keeps its place among the flagged ones when it is settled or archived.
 */
export function setInboxItemState(
  store: StoreDb,
  options: InboxPlace & { readonly id: string },
): InboxBefore | undefined {
  storeMissingChatRow(store, options.id);
  const previous = readInboxBefore(store, options.id);
  if (previous === undefined) return undefined;
  store.transaction(() => {
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(
           inbox_id, state, snoozed_until, snooze_label, updated_at, seen_arrived_at, is_flag_kept, settled_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, (SELECT arrived_at FROM inbox_items WHERE id = ?1),
           (SELECT flagged FROM inbox_items WHERE id = ?1),
           (SELECT ?5 FROM inbox_items WHERE id = ?1 AND flagged = 1 AND ?2 IN ('settled', 'archived')))
         ON CONFLICT(inbox_id) DO UPDATE SET
           state = excluded.state,
           snoozed_until = excluded.snoozed_until,
           snooze_label = excluded.snooze_label,
           updated_at = excluded.updated_at,
           seen_arrived_at = excluded.seen_arrived_at,
           is_flag_kept = MAX(is_flag_kept, excluded.is_flag_kept),
           settled_at = excluded.settled_at`,
      )
      .run(
        options.id,
        options.state,
        options.snoozedUntil ?? null,
        options.snoozeLabel ?? null,
        Date.now(),
      );
    store.db
      .prepare(`UPDATE inbox_items SET state = ?, rev = rev + 1 WHERE id = ?`)
      .run(options.state, options.id);
  });
  store.bumpRevision();
  return previous;
}

/**
 * Changes what was decided about a conversation that Apple Mail has yet to read into a rebuilt
 * index, for when it is back. Returns false when it is not waiting for that.
 */
export function setAbsentInboxItemState(
  store: StoreDb,
  options: InboxPlace & { readonly id: string },
): boolean {
  const updated = store.db
    .prepare(
      `UPDATE local_triage_intent SET state = ?, snoozed_until = ?, snooze_label = ?, updated_at = ?
       WHERE inbox_id = ? AND (inbox_id IN (SELECT inbox_id FROM mail_moved_conversations)
         OR (inbox_id LIKE 'rem-%' AND seen_arrived_at IS NOT NULL))`,
    )
    .run(
      options.state,
      options.snoozedUntil ?? null,
      options.snoozeLabel ?? null,
      Date.now(),
      options.id,
    );
  return updated.changes > 0;
}

/**
 * Whether an item is a chat with a flag, which is not put away until the flag is taken off.
 * Anything else is told by its id, without a read.
 */
export function isFlaggedChat(store: StoreDb, id: string): boolean {
  if (!id.startsWith(CHAT_INBOX_PREFIX)) return false;
  const sql = `SELECT 1 FROM inbox_items WHERE id = ? AND flagged = 1`;
  return sqlGet(store.db, sql, id) !== undefined;
}

const ENDED_SNOOZES_SQL = `SELECT t.inbox_id FROM local_triage_intent t WHERE t.state = 'snoozed'
  AND (t.snoozed_until <= ?1 OR EXISTS (SELECT 1 FROM inbox_items i
    WHERE i.id = t.inbox_id AND i.kind = 'channel' AND i.flagged = 1))`;

/**
 * Reopens any snoozed inbox items whose `snoozed_until` timestamp is due (`<= nowMs`), and a chat
 * that is flagged at once, which then is not news.
 */
export function wakeDueSnoozedItems(store: StoreDb, nowMs: number): number {
  const woken = store.transaction(() => {
    const res = store.db
      .prepare(
        `UPDATE inbox_items SET state = 'open', rev = rev + 1 WHERE id IN (${ENDED_SNOOZES_SQL})`,
      )
      .run(nowMs);
    store.db
      .prepare(
        `UPDATE local_triage_intent
         SET state = 'open', snoozed_until = NULL, snooze_label = NULL,
             woke_at = IIF(snoozed_until <= ?1, ?1, woke_at), updated_at = ?1
         WHERE inbox_id IN (${ENDED_SNOOZES_SQL})`,
      )
      .run(nowMs);
    return Number(res.changes);
  });
  if (woken > 0) {
    store.bumpRevision();
  }
  return woken;
}

/** Marks an inbox item read or unread and keeps it so across syncs. Returns whether it changed. */
export function setInboxItemUnread(store: StoreDb, id: string, unread: boolean): boolean {
  const next = unread ? 1 : 0;
  const changed = store.transaction(() => {
    storeMissingChatRow(store, id);
    const updated = store.db
      .prepare(`UPDATE inbox_items SET unread = ?, rev = rev + 1 WHERE id = ? AND unread <> ?`)
      .run(next, id, next);
    if (updated.changes === 0) return false;
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(inbox_id, state, unread_override, updated_at, seen_arrived_at)
         SELECT id, state, unread, ?, arrived_at FROM inbox_items WHERE id = ?
         ON CONFLICT(inbox_id) DO UPDATE SET unread_override = excluded.unread_override,
           updated_at = excluded.updated_at, seen_arrived_at = excluded.seen_arrived_at`,
      )
      .run(Date.now(), id);
    return true;
  });
  if (changed) store.bumpRevision();
  return changed;
}

function syncFlaggedChatItems(store: StoreDb, id: string): void {
  const row = sqlGet<{
    readonly kind: string;
    readonly flagged: number;
    readonly target_id: string | null;
    readonly thread_id: string | null;
    readonly channel_id: string | null;
  }>(
    store.db,
    `SELECT kind, flagged, target_id, thread_id, channel_id FROM inbox_items WHERE id = ?`,
    id,
  );
  if (row?.kind !== "channel") return;
  if (row.flagged === 1) {
    const ids = [row.target_id, row.thread_id].filter((v): v is string => v !== null);
    if (ids.length === 0) return;
    store.db
      .prepare(
        `UPDATE items SET flags_mask = flags_mask | ${String(FLAGGED_CHAT_FLAG)}
         WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .run(JSON.stringify(ids));
    return;
  }
  if (row.channel_id === null) return;
  store.db
    .prepare(
      `UPDATE items SET flags_mask = flags_mask & ~${String(FLAGGED_CHAT_FLAG)}
       WHERE container_id = ?`,
    )
    .run(row.channel_id);
}

/**
 * Toggles the local flag on an inbox item and persists the override across syncs. A snoozed chat
 * opens with it, and an archived one counts as settled, so that it stays in the list.
 */
export function toggleInboxItemFlag(store: StoreDb, id: string): void {
  const now = Date.now();
  store.transaction(() => {
    storeMissingChatRow(store, id);
    store.db
      .prepare(
        `UPDATE inbox_items SET flagged = CASE WHEN flagged = 1 THEN 0 ELSE 1 END,
           state = CASE WHEN kind != 'channel' THEN state WHEN state = 'archived' THEN 'settled'
             WHEN state = 'snoozed' THEN 'open' ELSE state END,
           rev = rev + 1
         WHERE id = ?`,
      )
      .run(id);
    syncFlaggedChatItems(store, id);
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(inbox_id, state, flagged_override, is_flag_kept, updated_at, seen_arrived_at)
         SELECT id, state, flagged, flagged, ?, arrived_at FROM inbox_items WHERE id = ?
         ON CONFLICT(inbox_id) DO UPDATE SET flagged_override = excluded.flagged_override,
           state = IIF(inbox_id LIKE 'chat-inbox:%', excluded.state, state),
           is_flag_kept = excluded.is_flag_kept,
           updated_at = excluded.updated_at, seen_arrived_at = excluded.seen_arrived_at`,
      )
      .run(now, id);
  });
  store.bumpRevision();
}

function buildStampedMessageId(accountAddress: string): string {
  const domain = accountAddress.includes("@")
    ? accountAddress.split("@")[1]?.replace(/[^a-zA-Z0-9.-]/g, "") || "airdust.local"
    : "airdust.local";
  return `<airdust-${NodeCrypto.randomUUID()}@${domain}>`;
}

function requireSomeone(...lists: ReadonlyArray<ReadonlyArray<MailAddress>>): void {
  if (lists.every((list) => list.length === 0))
    throw new KnownFailure("Add at least one recipient");
}

/** Validates To, Cc and Bcc and refuses a mail unless at least one valid address is named. */
export function validateMailRecipients(recipients: {
  readonly to: string;
  readonly cc?: string | undefined;
  readonly bcc?: string | undefined;
}): {
  readonly to: Array<MailAddress>;
  readonly cc: Array<MailAddress>;
  readonly bcc: Array<MailAddress>;
} {
  const to = requireMailAddresses(recipients.to);
  const cc = requireMailAddresses(recipients.cc ?? "");
  const bcc = requireMailAddresses(recipients.bcc ?? "");
  requireSomeone(to, cc, bcc);
  return { to, cc, bcc };
}

/** Stages a mail reply into the durable `outbox` (strictly no-send when `allowSend = false`). */
export function stageMailReply(
  store: StoreDb,
  options: SignedMail &
    MessageText & {
      readonly inboxId: string;
      /** The conversation the answered message is in. */
      readonly threadId?: string | undefined;
      readonly accountId: string;
      readonly accountAddress: string;
      readonly to: string;
      readonly cc: string;
      readonly bcc: string;
      readonly subject: string;
      readonly inReplyTo?: string | undefined;
      readonly references: string;
      readonly replyMode?: string | undefined;
      readonly answeredItemId?: string | undefined;
      readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
      readonly original?: OutgoingFile | undefined;
    },
): { readonly outboxId: string; readonly state: string } {
  const { to, cc, bcc } = validateMailRecipients(options);
  const opId = `mail-reply-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const messageId = buildStampedMessageId(options.accountAddress);
  return store.transaction(() => {
    const staged = store.stageOutboxAction({
      opId,
      accountId: options.accountId,
      accountAddress: options.accountAddress,
      kind: "mail_reply",
      summary: `Reply on ${options.inboxId}`,
      payload: {
        ...options,
        to: formatMailAddresses(to),
        cc: formatMailAddresses(cc),
        bcc: formatMailAddresses(bcc),
        recipients: formatMailAddresses([...to, ...cc, ...bcc]),
        messageId,
      },
    });
    return { outboxId: staged.id, state: staged.state };
  });
}

/** Stages a brand-new composed email into the durable `outbox` without touching open mail detail. */
export function stageNewMail(
  store: StoreDb,
  options: SignedMail &
    MessageText & {
      readonly accountId: string;
      readonly accountAddress: string;
      readonly to: string;
      readonly cc?: string | undefined;
      readonly bcc?: string | undefined;
      readonly subject: string;
      readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
      readonly original?: OutgoingFile | undefined;
      readonly meetingAsk?: MeetingAskDetails | undefined;
    },
): { readonly outboxId: string; readonly state: string } {
  const to = requireMailAddresses(options.to);
  const cc = requireMailAddresses(options.cc ?? "");
  const bcc = requireMailAddresses(options.bcc ?? "");
  requireSomeone(to, cc, bcc);
  const opId = `mail-new-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const messageId = buildStampedMessageId(options.accountAddress);
  return store.transaction(() => {
    const staged = store.stageOutboxAction({
      opId,
      accountId: options.accountId,
      accountAddress: options.accountAddress,
      kind: "mail_new",
      summary: `Email to ${formatMailAddresses([...to, ...cc, ...bcc])}: ${options.subject || "(no subject)"}`,
      payload: {
        ...options,
        to: formatMailAddresses(to),
        cc: formatMailAddresses(cc),
        bcc: formatMailAddresses(bcc),
        messageId,
      },
    });
    return { outboxId: staged.id, state: staged.state };
  });
}
