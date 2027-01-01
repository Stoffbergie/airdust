import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { forgetFinishedMailMove } from "../appleMail/MailWritebackQueue.ts";
import { readMailCursor, writeMailCursor } from "./mailCursors.ts";
import { mailItemId } from "./mailIngest.ts";
import { makeThreadAndInboxIds, personMeta } from "./mailSyncHelpers.ts";

export function resolveStartCutoffMs(store: StoreDb, nowMs: number): number {
  const known = Number(readMailCursor(store, "start_cutoff"));
  if (Number.isFinite(known) && known > 0) return known;
  writeMailCursor(store, "start_cutoff", String(nowMs));
  return nowMs;
}

/** What decides the inbox row of every conversation in a pass. */
export interface MailTriagePass {
  readonly nowMs: number;
  readonly startMode: "zero" | "unread" | "all";
  readonly cutoffMs: number;
  readonly isFixture: boolean;
}

interface MailThreadSync extends MailTriagePass {
  readonly messages: ReadonlyArray<MailEnvelopeRecord>;
}

type InboxRowValues = Readonly<Record<string, string | number | null>>;

/** What the store has that decides the inbox row of a conversation. */
export interface StoredConversation {
  readonly row: InboxRowValues | undefined;
  readonly triage: StoredTriage | undefined;
  readonly accountLabel: string;
  /** The text to show when Apple Mail has no summary. */
  readonly snippet: string;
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
  options: MailThreadSync & { readonly newest: MailEnvelopeRecord },
  known: InboxRowValues | undefined,
): string {
  const { messages, newest, startMode } = options;
  if (options.isFixture || startMode === "all") return "open";
  const isNewMail = newest.dateReceivedMs >= options.cutoffMs;
  if (startMode === "zero") return isNewMail ? "open" : "settled";
  if (messages.some((message) => !message.read)) return "open";
  if (known !== undefined && Number(known["arrived_at"]) >= newest.dateReceivedMs) {
    return String(known["state"]);
  }
  return isNewMail ? "open" : "settled";
}

/** Whether mail came in after the user last decided about the conversation. */
function hasNewerMail(newest: MailEnvelopeRecord, triage: StoredTriage): boolean {
  return newest.dateReceivedMs > triage.seen_arrived_at;
}

function readProviderMarks(messages: ReadonlyArray<MailEnvelopeRecord>) {
  return {
    unread: messages.some((message) => !message.read) ? 1 : 0,
    flagged: messages.some((message) => message.flagged) ? 1 : 0,
  };
}

function resolveMailTriageState(
  options: MailThreadSync & { readonly newest: MailEnvelopeRecord },
  { row, triage }: StoredConversation,
): { readonly state: string; readonly unread: number; readonly flagged: number } {
  const provider = readProviderMarks(options.messages);
  if (triage === undefined) return { state: untouchedMailState(options, row), ...provider };
  const flagged = triage.flagged_override ?? provider.flagged;
  if (hasNewerMail(options.newest, triage)) {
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

const INBOX_ROW_COLUMNS = Object.keys({
  account_id: true,
  account_label: true,
  target_id: true,
  thread_id: true,
  sender: true,
  title: true,
  snippet: true,
  time_label: true,
  group_label: true,
  arrived_at: true,
  initials: true,
  tint: true,
  avatar_url: true,
  state: true,
  unread: true,
  flagged: true,
} satisfies Record<keyof MailInboxRow, true>) as ReadonlyArray<keyof MailInboxRow>;

function isSameRow(stored: InboxRowValues | undefined, row: MailInboxRow): boolean {
  return stored !== undefined && INBOX_ROW_COLUMNS.every((name) => stored[name] === row[name]);
}

function writeInboxRow(store: StoreDb, inboxId: string, row: MailInboxRow, nowMs: number): void {
  store.db
    .prepare(
      `INSERT INTO inbox_items(id, source, kind, ${INBOX_ROW_COLUMNS.join(", ")})
       VALUES (?, 'mail', 'mail', ${INBOX_ROW_COLUMNS.map(() => "?").join(", ")})
       ON CONFLICT(id) DO UPDATE SET
         ${INBOX_ROW_COLUMNS.map((name) => `${name} = excluded.${name}`).join(", ")}, rev = rev + 1`,
    )
    .run(inboxId, ...INBOX_ROW_COLUMNS.map((name) => row[name]));
  store.db
    .prepare(
      `INSERT OR IGNORE INTO handles(handle, kind, account_id, source, target_id, updated_at)
       VALUES (?, 'mail', ?, 'mail', ?, ?)`,
    )
    .run(`airdust:mail/${inboxId}`, row.account_id, inboxId, nowMs);
}

const TRIAGE_COLUMNS = `t.state, t.unread_override, t.flagged_override,
  coalesce(t.seen_arrived_at, min(i.arrived_at, t.updated_at), t.updated_at) AS seen_arrived_at`;

function readSnippet(store: StoreDb, message: MailEnvelopeRecord): string {
  const stored = sqlGet<{ readonly snippet: string }>(
    store.db,
    `SELECT snippet FROM items WHERE id = ?`,
    mailItemId(message.rowId),
  );
  return stored?.snippet ?? "";
}

function readStoredConversation(
  store: StoreDb,
  inboxId: string,
  newest: MailEnvelopeRecord,
): StoredConversation {
  const account = sqlGet<{ readonly label: string; readonly address: string }>(
    store.db,
    `SELECT label, address FROM accounts WHERE id = ?`,
    newest.accountId,
  );
  return {
    row: sqlGet<InboxRowValues>(
      store.db,
      `SELECT ${INBOX_ROW_COLUMNS.join(", ")} FROM inbox_items WHERE id = ?`,
      inboxId,
    ),
    triage: sqlGet<StoredTriage>(
      store.db,
      `SELECT ${TRIAGE_COLUMNS}
       FROM local_triage_intent t LEFT JOIN inbox_items i ON i.id = t.inbox_id
       WHERE t.inbox_id = ?`,
      inboxId,
    ),
    accountLabel: account?.label || account?.address || newest.accountId,
    snippet: newest.summary || readSnippet(store, newest),
  };
}

/** Reads many mail conversations of the inbox at once, to find the few that need work. */
export function readStoredConversations(
  store: StoreDb,
  inboxIds: ReadonlyArray<string>,
  snippets: ReadonlyMap<string, string>,
): ReadonlyMap<string, StoredConversation> {
  const wantedIds = JSON.stringify(inboxIds);
  const triages = sqlAll<StoredTriage & { readonly inbox_id: string }>(
    store.db,
    `SELECT t.inbox_id, ${TRIAGE_COLUMNS}
     FROM json_each(?) wanted
     CROSS JOIN local_triage_intent t ON t.inbox_id = wanted.value
     JOIN inbox_items i ON i.id = t.inbox_id`,
    wantedIds,
  );
  const triageById = new Map(triages.map((triage) => [triage.inbox_id, triage]));
  const rows = sqlAll<InboxRowValues & { readonly id: string }>(
    store.db,
    `SELECT i.id, ${INBOX_ROW_COLUMNS.map((name) => `i.${name}`).join(", ")},
            coalesce(nullif(a.label, ''), nullif(a.address, ''), i.account_id) AS label_now
     FROM json_each(?) wanted
     CROSS JOIN inbox_items i ON i.id = wanted.value
     LEFT JOIN accounts a ON a.id = i.account_id`,
    wantedIds,
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        row,
        triage: triageById.get(row.id),
        accountLabel: String(row["label_now"]),
        snippet: snippets.get(String(row["target_id"])) ?? "",
      },
    ]),
  );
}

function buildInboxRow(
  options: MailThreadSync & { readonly newest: MailEnvelopeRecord },
  stored: StoredConversation,
): MailInboxRow {
  const { newest, nowMs, isFixture } = options;
  const meta = personMeta(newest.senderEmail, newest.senderName, isFixture);
  return {
    account_id: newest.accountId,
    account_label: stored.accountLabel,
    target_id: mailItemId(newest.rowId),
    thread_id: makeThreadAndInboxIds(newest, isFixture).threadId,
    sender: newest.senderName,
    title: newest.subject,
    snippet: newest.summary || stored.snippet,
    time_label: formatClock(newest.dateReceivedMs, isFixture),
    group_label: formatDayLabel(newest.dateReceivedMs, nowMs, isFixture),
    arrived_at: newest.dateReceivedMs,
    initials: meta.initials,
    tint: meta.tint,
    avatar_url: meta.avatar ?? null,
    ...resolveMailTriageState(options, stored),
  };
}

/** Whether `syncMailInboxRow` would leave everything about a conversation as it is. */
export function isInboxRowSettled(stored: StoredConversation, options: MailThreadSync): boolean {
  const newest = options.messages[0];
  if (newest === undefined) return true;
  const { triage } = stored;
  const provider = readProviderMarks(options.messages);
  const isTriageSettled =
    triage === undefined ||
    (triage.unread_override !== provider.unread &&
      triage.flagged_override !== provider.flagged &&
      !hasNewerMail(newest, triage));
  return isTriageSettled && isSameRow(stored.row, buildInboxRow({ ...options, newest }, stored));
}

/** Brings one conversation's inbox row up to date, given its messages newest first. */
export function syncMailInboxRow(store: StoreDb, options: MailThreadSync): boolean {
  const { messages, nowMs, isFixture } = options;
  const newest = messages[0];
  if (newest === undefined) return false;
  const { inboxId } = makeThreadAndInboxIds(newest, isFixture);
  const stored = readStoredConversation(store, inboxId, newest);
  if (stored.triage !== undefined) {
    dropMatchedOverrides(store, inboxId, readProviderMarks(messages));
    if (hasNewerMail(newest, stored.triage)) {
      reopenForNewMail(store, inboxId, newest.dateReceivedMs);
    }
  }
  const row = buildInboxRow({ ...options, newest }, stored);
  if (isSameRow(stored.row, row)) return false;
  writeInboxRow(store, inboxId, row, nowMs);
  return true;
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
