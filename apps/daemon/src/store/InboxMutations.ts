// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { StoreDb } from "./StoreDb.ts";

/** Updates local inbox triage state (`settled`, `archived`, `deleted`, `snoozed`, or `open` undo). */
export function setInboxItemState(
  store: StoreDb,
  options: {
    readonly id: string;
    readonly state: "open" | "settled" | "archived" | "deleted" | "snoozed";
    readonly snoozeLabel?: string | undefined;
    readonly snoozedUntil?: number | undefined;
  },
): void {
  const now = Date.now();
  store.transaction(() => {
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(inbox_id, state, snoozed_until, snooze_label, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(inbox_id) DO UPDATE SET
           state = excluded.state,
           snoozed_until = excluded.snoozed_until,
           snooze_label = excluded.snooze_label,
           updated_at = excluded.updated_at`,
      )
      .run(
        options.id,
        options.state,
        options.snoozedUntil ?? null,
        options.snoozeLabel ?? null,
        now,
      );
    store.db
      .prepare(`UPDATE inbox_items SET state = ?, rev = rev + 1 WHERE id = ?`)
      .run(options.state, options.id);
  });
  store.bumpRevision();
}

/** Reopens any snoozed inbox items whose `snoozed_until` timestamp is due (`<= nowMs`). */
export function wakeDueSnoozedItems(store: StoreDb, nowMs: number): number {
  const woken = store.transaction(() => {
    const res = store.db
      .prepare(
        `UPDATE inbox_items
         SET state = 'open', rev = rev + 1
         WHERE id IN (
           SELECT inbox_id FROM local_triage_intent
           WHERE state = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ?
         )`,
      )
      .run(nowMs);
    store.db
      .prepare(
        `UPDATE local_triage_intent
         SET state = 'open', snoozed_until = NULL, snooze_label = NULL, updated_at = ?
         WHERE state = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ?`,
      )
      .run(nowMs, nowMs);
    return Number(res.changes);
  });
  if (woken > 0) {
    store.bumpRevision();
  }
  return woken;
}

/** Marks an inbox item as read locally and persists the override across syncs. */
export function markInboxItemRead(store: StoreDb, id: string): void {
  const now = Date.now();
  store.transaction(() => {
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(inbox_id, state, unread_override, updated_at)
         VALUES (?, 'open', 0, ?)
         ON CONFLICT(inbox_id) DO UPDATE SET unread_override = 0, updated_at = excluded.updated_at`,
      )
      .run(id, now);
    store.db
      .prepare(`UPDATE inbox_items SET unread = 0, rev = rev + 1 WHERE id = ? AND unread = 1`)
      .run(id);
  });
  store.bumpRevision();
}

/** Toggles the local flag on an inbox item and persists the override across syncs. */
export function toggleInboxItemFlag(store: StoreDb, id: string): void {
  const now = Date.now();
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE inbox_items SET flagged = CASE WHEN flagged = 1 THEN 0 ELSE 1 END, rev = rev + 1 WHERE id = ?`,
      )
      .run(id);
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(inbox_id, state, flagged_override, updated_at)
         SELECT id, state, flagged, ? FROM inbox_items WHERE id = ?
         ON CONFLICT(inbox_id) DO UPDATE SET flagged_override = excluded.flagged_override, updated_at = excluded.updated_at`,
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

/** Stages a mail reply into the durable `outbox` (strictly no-send when `allowSend = false`). */
export function stageMailReply(
  store: StoreDb,
  options: {
    readonly inboxId: string;
    readonly accountId: string;
    readonly accountAddress: string;
    readonly body: string;
    readonly recipients?: string | undefined;
  },
): { readonly outboxId: string; readonly state: string } {
  const opId = `mail-reply-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const messageId = buildStampedMessageId(options.accountAddress);
  return store.transaction(() => {
    const staged = store.stageOutboxAction({
      opId,
      accountId: options.accountId,
      accountAddress: options.accountAddress,
      kind: "mail_reply",
      summary: `Reply on ${options.inboxId}`,
      payload: { ...options, messageId },
    });
    return { outboxId: staged.id, state: staged.state };
  });
}

/** Stages a brand-new composed email into the durable `outbox` without touching open mail detail. */
export function stageNewMail(
  store: StoreDb,
  options: {
    readonly accountId: string;
    readonly accountAddress: string;
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly attachmentNames?: ReadonlyArray<string> | undefined;
  },
): { readonly outboxId: string; readonly state: string } {
  const opId = `mail-new-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const messageId = buildStampedMessageId(options.accountAddress);
  const hasAttachments =
    options.attachmentNames !== undefined &&
    options.attachmentNames.some((name) => name.trim().length > 0);
  return store.transaction(() => {
    const staged = store.stageOutboxAction({
      opId,
      accountId: options.accountId,
      accountAddress: options.accountAddress,
      kind: "mail_new",
      summary: `Email to ${options.to}: ${options.subject || "(no subject)"}`,
      payload: { ...options, messageId },
      forceNoSend: hasAttachments,
    });
    return { outboxId: staged.id, state: staged.state };
  });
}
