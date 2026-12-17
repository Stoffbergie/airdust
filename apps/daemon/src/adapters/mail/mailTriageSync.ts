import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";
import type { MailMembershipSets } from "./mailMetadata.ts";
import {
  formatDayGroup,
  formatShortTime,
  makeThreadAndInboxIds,
  personMeta,
} from "./mailSyncHelpers.ts";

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

function initialMailState(
  newest: MailEnvelopeRecord,
  startMode: "zero" | "unread" | "all",
  cutoffMs: number,
  isFixture: boolean,
): "open" | "settled" {
  if (isFixture || startMode === "all") return "open";
  if (startMode === "unread") return newest.read ? "settled" : "open";
  return newest.dateReceivedMs >= cutoffMs ? "open" : "settled";
}

const PRESERVED_STATES = new Set(["settled", "archived", "snoozed"]);

function resolveUntriagedMailState(
  store: StoreDb,
  options: {
    readonly inboxId: string;
    readonly newest: MailEnvelopeRecord;
    readonly startMode: "zero" | "unread" | "all";
    readonly cutoffMs: number;
    readonly isFixture: boolean;
  },
): string {
  const existing = sqlGet<{ readonly state: string; readonly arrived_at: number }>(
    store.db,
    `SELECT state, arrived_at FROM inbox_items WHERE id = ?`,
    options.inboxId,
  );
  if (
    existing !== undefined &&
    PRESERVED_STATES.has(existing.state) &&
    options.newest.dateReceivedMs <= existing.arrived_at
  ) {
    return existing.state;
  }
  return initialMailState(options.newest, options.startMode, options.cutoffMs, options.isFixture);
}

function resolveMailTriageState(
  store: StoreDb,
  options: {
    readonly inboxId: string;
    readonly newest: MailEnvelopeRecord;
    readonly nowMs: number;
    readonly startMode: "zero" | "unread" | "all";
    readonly cutoffMs: number;
    readonly isFixture: boolean;
  },
): { readonly state: string; readonly unread: number; readonly flagged: number } {
  const { inboxId, newest, nowMs } = options;
  const triage = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
    readonly updated_at: number;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override, updated_at
     FROM local_triage_intent WHERE inbox_id = ?`,
    inboxId,
  );
  const providerUnread = newest.read ? 0 : 1;
  const providerFlagged = newest.flagged ? 1 : 0;
  if (triage === undefined) {
    return {
      state: resolveUntriagedMailState(store, options),
      unread: providerUnread,
      flagged: providerFlagged,
    };
  }
  const reopened =
    (triage.state === "settled" || triage.state === "archived") &&
    newest.dateReceivedMs > triage.updated_at;
  if (reopened) {
    store.db
      .prepare(`UPDATE local_triage_intent SET state = 'open', updated_at = ? WHERE inbox_id = ?`)
      .run(nowMs, inboxId);
    return {
      state: "open",
      unread: providerUnread,
      flagged: triage.flagged_override ?? providerFlagged,
    };
  }
  return {
    state: triage.state,
    unread: triage.unread_override ?? providerUnread,
    flagged: triage.flagged_override ?? providerFlagged,
  };
}

export function upsertMailInboxRow(
  store: StoreDb,
  options: {
    readonly newest: MailEnvelopeRecord;
    readonly nowMs: number;
    readonly startMode: "zero" | "unread" | "all";
    readonly cutoffMs: number;
    readonly isFixture: boolean;
  },
): void {
  const { newest, nowMs, isFixture } = options;
  const { threadId, inboxId } = makeThreadAndInboxIds(newest, isFixture);
  const meta = personMeta(newest.senderEmail, newest.senderName, isFixture);
  const triage = resolveMailTriageState(store, {
    inboxId,
    newest,
    nowMs,
    startMode: options.startMode,
    cutoffMs: options.cutoffMs,
    isFixture,
  });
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
      formatShortTime(newest.dateReceivedMs, isFixture),
      formatDayGroup(newest.dateReceivedMs, nowMs, isFixture),
      newest.dateReceivedMs,
      meta.initials,
      meta.tint,
      meta.avatar ?? null,
      triage.state,
      triage.unread,
      triage.flagged,
    );
}

export function reconcileRemovedMailRows(store: StoreDb, membership: MailMembershipSets): void {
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
    readonly account_id: string;
    readonly thread_id: string;
  }>(
    store.db,
    `SELECT id, account_id, thread_id FROM inbox_items WHERE source = 'mail' AND kind = 'mail'`,
  );
  for (const row of existingInbox) {
    if (!survivingInboxThreads.has(row.thread_id)) {
      store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(row.id);
      store.db.prepare(`DELETE FROM handles WHERE handle = ?`).run(`airdust:mail/${row.id}`);
      store.deleteEntityTrigrams(row.account_id, "attachment", row.id);
    }
  }
}
