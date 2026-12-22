import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { forgetFinishedMailMove, settleFinishedMailMoves } from "../../store/MailWritebackQueue.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";
import type { MailMembershipSets } from "./mailMetadata.ts";
import { makeThreadAndInboxIds, personMeta } from "./mailSyncHelpers.ts";

export function resolveStartCutoffMs(store: StoreDb, nowMs: number): number {
  const existing = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = 'mail:config' AND container_id = 'start_cutoff'`,
  );
  if (existing !== undefined) {
    const parsed = Number(existing.cursor_value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  store.db
    .prepare(
      `INSERT OR REPLACE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES ('mail:config', 'start_cutoff', ?, ?)`,
    )
    .run(String(nowMs), nowMs);
  return nowMs;
}

interface MailThreadSync {
  readonly messages: ReadonlyArray<MailEnvelopeRecord>;
  readonly nowMs: number;
  readonly startMode: "zero" | "unread" | "all";
  readonly cutoffMs: number;
  readonly isFixture: boolean;
}

function initialMailState(
  store: StoreDb,
  options: MailThreadSync & { readonly inboxId: string; readonly newest: MailEnvelopeRecord },
  isUnread: boolean,
): string {
  const { newest, startMode } = options;
  if (options.isFixture || startMode === "all") return "open";
  const isNewMail = newest.dateReceivedMs >= options.cutoffMs;
  if (startMode === "zero") return isNewMail ? "open" : "settled";
  if (isUnread) return "open";
  const known = sqlGet<{ readonly state: string; readonly arrived_at: number }>(
    store.db,
    `SELECT state, arrived_at FROM inbox_items WHERE id = ?`,
    options.inboxId,
  );
  if (known !== undefined && known.arrived_at >= newest.dateReceivedMs) return known.state;
  return isNewMail ? "open" : "settled";
}

interface StoredTriage {
  readonly state: string;
  readonly unread_override: number | null;
  readonly flagged_override: number | null;
  readonly seen_arrived_at: number;
}

function reopenForNewMail(store: StoreDb, inboxId: string, arrivedAt: number, nowMs: number): void {
  store.db
    .prepare(
      `UPDATE local_triage_intent
       SET state = 'open', unread_override = NULL, snoozed_until = NULL, snooze_label = NULL,
           updated_at = ?, seen_arrived_at = ?
       WHERE inbox_id = ?`,
    )
    .run(nowMs, arrivedAt, inboxId);
  forgetFinishedMailMove(store, inboxId);
}

function dropMatchedOverrides(
  store: StoreDb,
  inboxId: string,
  provider: { readonly unread: number; readonly flagged: number },
): void {
  store.db
    .prepare(
      `UPDATE local_triage_intent
       SET unread_override = NULLIF(unread_override, ?), flagged_override = NULLIF(flagged_override, ?)
       WHERE inbox_id = ? AND (unread_override = ? OR flagged_override = ?)`,
    )
    .run(provider.unread, provider.flagged, inboxId, provider.unread, provider.flagged);
}

function resolveMailTriageState(
  store: StoreDb,
  options: MailThreadSync & { readonly inboxId: string; readonly newest: MailEnvelopeRecord },
): { readonly state: string; readonly unread: number; readonly flagged: number } {
  const { inboxId, messages, newest, nowMs } = options;
  const triage = sqlGet<StoredTriage>(
    store.db,
    `SELECT t.state, t.unread_override, t.flagged_override,
            coalesce(t.seen_arrived_at, min(i.arrived_at, t.updated_at), t.updated_at)
              AS seen_arrived_at
     FROM local_triage_intent t LEFT JOIN inbox_items i ON i.id = t.inbox_id
     WHERE t.inbox_id = ?`,
    inboxId,
  );
  const provider = {
    unread: messages.some((message) => !message.read) ? 1 : 0,
    flagged: messages.some((message) => message.flagged) ? 1 : 0,
  };
  if (triage === undefined) {
    return { state: initialMailState(store, options, provider.unread === 1), ...provider };
  }
  const flagged = triage.flagged_override ?? provider.flagged;
  dropMatchedOverrides(store, inboxId, provider);
  if (newest.dateReceivedMs > triage.seen_arrived_at) {
    reopenForNewMail(store, inboxId, newest.dateReceivedMs, nowMs);
    return { state: "open", unread: provider.unread, flagged };
  }
  return { state: triage.state, unread: triage.unread_override ?? provider.unread, flagged };
}

export function upsertMailInboxRow(store: StoreDb, options: MailThreadSync): void {
  const { messages, nowMs, isFixture } = options;
  const newest = [...messages].sort((a, b) => b.dateReceivedMs - a.dateReceivedMs)[0];
  if (newest === undefined) return;
  const { threadId, inboxId } = makeThreadAndInboxIds(newest, isFixture);
  const meta = personMeta(newest.senderEmail, newest.senderName, isFixture);
  const triage = resolveMailTriageState(store, { ...options, inboxId, newest });
  store.db
    .prepare(
      `INSERT OR REPLACE INTO handles(handle, kind, account_id, source, target_id, updated_at)
       VALUES (?, 'mail', ?, 'mail', ?, ?)`,
    )
    .run(`airdust:mail/${inboxId}`, newest.accountId, inboxId, nowMs);
  const accountRow = sqlGet<{ readonly label: string }>(
    store.db,
    `SELECT label FROM accounts WHERE id = ?`,
    newest.accountId,
  );
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, sender, title,
         snippet, time_label, group_label, arrived_at, initials, tint, avatar_url, state,
         unread, flagged
       ) VALUES (?, ?, ?, 'mail', 'mail', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      inboxId,
      newest.accountId,
      accountRow?.label || newest.accountAddress,
      `mail-row-${String(newest.rowId)}`,
      threadId,
      newest.senderName,
      newest.subject,
      newest.summary,
      formatClock(newest.dateReceivedMs, isFixture),
      formatDayLabel(newest.dateReceivedMs, nowMs, isFixture),
      newest.dateReceivedMs,
      meta.initials,
      meta.tint,
      meta.avatar ?? null,
      triage.state,
      triage.unread,
      triage.flagged,
    );
}

/** Apple Mail reuses row numbers after an index rebuild, possibly for another account's message. */
export function removeItemOfOtherAccount(store: StoreDb, itemId: string, accountId: string): void {
  const stored = sqlGet<{ readonly account_id: string }>(
    store.db,
    `SELECT account_id FROM items WHERE id = ?`,
    itemId,
  );
  if (stored !== undefined && stored.account_id !== accountId) {
    store.deleteItem(itemId);
  }
}

export function reconcileRemovedMailRows(
  store: StoreDb,
  membership: MailMembershipSets,
  indexReadAt: number,
): void {
  const existingItems = sqlAll<{ readonly id: string; readonly external_id: string }>(
    store.db,
    `SELECT id, external_id FROM items WHERE source = 'mail' AND kind = 'mail'`,
  );
  for (const row of existingItems) {
    if (!membership.activeRowIds.has(row.external_id)) {
      store.deleteItem(row.id);
    }
  }
  const survivingInboxThreads = new Set<string>();
  for (const row of sqlAll<{ readonly external_id: string; readonly thread_id: string }>(
    store.db,
    `SELECT external_id, thread_id FROM items WHERE source = 'mail' AND kind = 'mail'`,
  )) {
    if (membership.inboxRowIds.has(row.external_id)) {
      survivingInboxThreads.add(row.thread_id);
    }
  }
  const existingInbox = sqlAll<{
    readonly id: string;
    readonly thread_id: string;
  }>(store.db, `SELECT id, thread_id FROM inbox_items WHERE source = 'mail' AND kind = 'mail'`);
  for (const row of existingInbox) {
    if (!survivingInboxThreads.has(row.thread_id)) {
      store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(row.id);
      store.db.prepare(`DELETE FROM handles WHERE handle = ?`).run(`airdust:mail/${row.id}`);
    }
  }
  settleFinishedMailMoves(store, indexReadAt);
}
