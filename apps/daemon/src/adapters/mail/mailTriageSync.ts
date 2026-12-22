import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { forgetFinishedMailMove } from "../../store/MailWritebackQueue.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";
import { readMailCursor, writeMailCursor } from "./mailCursors.ts";
import { mailItemId } from "./mailIngest.ts";
import { makeThreadAndInboxIds, personMeta } from "./mailSyncHelpers.ts";

export function resolveStartCutoffMs(store: StoreDb, nowMs: number): number {
  const known = Number(readMailCursor(store, "start_cutoff"));
  if (Number.isFinite(known) && known > 0) return known;
  writeMailCursor(store, "start_cutoff", String(nowMs));
  return nowMs;
}

interface MailThreadSync {
  readonly messages: ReadonlyArray<MailEnvelopeRecord>;
  readonly nowMs: number;
  readonly startMode: "zero" | "unread" | "all";
  readonly cutoffMs: number;
  readonly isFixture: boolean;
}

interface StoredTriage {
  readonly state: string;
  readonly unread_override: number | null;
  readonly flagged_override: number | null;
  readonly seen_arrived_at: number;
}

function reopenForNewMail(store: StoreDb, inboxId: string, arrivedAt: number): void {
  store.db
    .prepare(
      `UPDATE local_triage_intent
       SET state = 'open', unread_override = NULL, snoozed_until = NULL, snooze_label = NULL,
           updated_at = ?, seen_arrived_at = ?
       WHERE inbox_id = ?`,
    )
    .run(arrivedAt, arrivedAt, inboxId);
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

/** Decides where a conversation belongs that the user has not acted on in Airdust. */
function untouchedMailState(
  store: StoreDb,
  options: MailThreadSync & { readonly inboxId: string; readonly newest: MailEnvelopeRecord },
): string {
  const { messages, newest, startMode } = options;
  if (options.isFixture || startMode === "all") return "open";
  const isNewMail = newest.dateReceivedMs >= options.cutoffMs;
  if (startMode === "zero") return isNewMail ? "open" : "settled";
  if (messages.some((message) => !message.read)) return "open";
  const known = sqlGet<{ readonly state: string; readonly arrived_at: number }>(
    store.db,
    `SELECT state, arrived_at FROM inbox_items WHERE id = ?`,
    options.inboxId,
  );
  if (known !== undefined && known.arrived_at >= newest.dateReceivedMs) return known.state;
  return isNewMail ? "open" : "settled";
}

function resolveMailTriageState(
  store: StoreDb,
  options: MailThreadSync & { readonly inboxId: string; readonly newest: MailEnvelopeRecord },
): { readonly state: string; readonly unread: number; readonly flagged: number } {
  const { inboxId, messages, newest } = options;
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
    return { state: untouchedMailState(store, options), ...provider };
  }
  const flagged = triage.flagged_override ?? provider.flagged;
  dropMatchedOverrides(store, inboxId, provider);
  if (newest.dateReceivedMs > triage.seen_arrived_at) {
    reopenForNewMail(store, inboxId, newest.dateReceivedMs);
    return { state: "open", unread: provider.unread, flagged };
  }
  return { state: triage.state, unread: triage.unread_override ?? provider.unread, flagged };
}

/** Row values Airdust shows for a conversation, in the order the upsert binds them. */
interface MailInboxRow {
  readonly account_id: string;
  readonly account_label: string;
  readonly target_id: string;
  readonly thread_id: string;
  readonly sender: string;
  readonly title: string;
  readonly snippet: string;
  readonly time_label: string;
  readonly group_label: string;
  readonly arrived_at: number;
  readonly initials: string;
  readonly tint: string;
  readonly avatar_url: string | null;
  readonly state: string;
  readonly unread: number;
  readonly flagged: number;
}

function writeInboxRow(store: StoreDb, inboxId: string, row: MailInboxRow, nowMs: number): boolean {
  const columns = Object.keys(row);
  const values = Object.values(row) as Array<string | number | null>;
  const existing = sqlGet<Record<string, string | number | null>>(
    store.db,
    `SELECT ${columns.join(", ")} FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (existing !== undefined && columns.every((name, i) => existing[name] === values[i])) {
    return false;
  }
  store.db
    .prepare(
      `INSERT INTO inbox_items(id, source, kind, ${columns.join(", ")})
       VALUES (?, 'mail', 'mail', ${columns.map(() => "?").join(", ")})
       ON CONFLICT(id) DO UPDATE SET
         ${columns.map((name) => `${name} = excluded.${name}`).join(", ")}, rev = rev + 1`,
    )
    .run(inboxId, ...values);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO handles(handle, kind, account_id, source, target_id, updated_at)
       VALUES (?, 'mail', ?, 'mail', ?, ?)`,
    )
    .run(`airdust:mail/${inboxId}`, row.account_id, inboxId, nowMs);
  return true;
}

function snippetOf(store: StoreDb, message: MailEnvelopeRecord): string {
  if (message.summary !== "") return message.summary;
  const stored = sqlGet<{ readonly snippet: string }>(
    store.db,
    `SELECT snippet FROM items WHERE id = ?`,
    mailItemId(message.rowId),
  );
  return stored?.snippet ?? "";
}

/** Brings one conversation's inbox row up to date, given its messages newest first. */
export function syncMailInboxRow(store: StoreDb, options: MailThreadSync): boolean {
  const { messages, nowMs, isFixture } = options;
  const newest = messages[0];
  if (newest === undefined) return false;
  const { threadId, inboxId } = makeThreadAndInboxIds(newest, isFixture);
  const meta = personMeta(newest.senderEmail, newest.senderName, isFixture);
  const account = sqlGet<{ readonly label: string; readonly address: string }>(
    store.db,
    `SELECT label, address FROM accounts WHERE id = ?`,
    newest.accountId,
  );
  const triage = resolveMailTriageState(store, { ...options, inboxId, newest });
  return writeInboxRow(
    store,
    inboxId,
    {
      account_id: newest.accountId,
      account_label: account?.label || account?.address || newest.accountId,
      target_id: mailItemId(newest.rowId),
      thread_id: threadId,
      sender: newest.senderName,
      title: newest.subject,
      snippet: snippetOf(store, newest),
      time_label: formatClock(newest.dateReceivedMs, isFixture),
      group_label: formatDayLabel(newest.dateReceivedMs, nowMs, isFixture),
      arrived_at: newest.dateReceivedMs,
      initials: meta.initials,
      tint: meta.tint,
      avatar_url: meta.avatar ?? null,
      ...triage,
    },
    nowMs,
  );
}

export function removeInboxRow(store: StoreDb, inboxId: string): void {
  store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(inboxId);
  store.db.prepare(`DELETE FROM handles WHERE handle = ?`).run(`airdust:mail/${inboxId}`);
}

/** Drops inbox rows whose conversation no longer has a message in the inbox. */
export function removeStaleInboxRows(store: StoreDb, currentIds: ReadonlySet<string>): number {
  let removed = 0;
  for (const row of sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM inbox_items WHERE source = 'mail' AND kind = 'mail'`,
  )) {
    if (currentIds.has(row.id)) continue;
    removeInboxRow(store, row.id);
    removed += 1;
  }
  return removed;
}
