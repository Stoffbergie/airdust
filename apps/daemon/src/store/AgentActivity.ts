// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { AgentActivityView } from "@airdust/contracts";

import { CALENDAR_CHANGE_KIND, CALENDAR_EVENT_KIND } from "./meetingPayload.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const KEPT_PER_CONNECTION = 200;
const SHOWN_PER_CONNECTION = 40;
const OUTBOX_ID_PREFIX = "outbox-";
const UNDERWAY = new Set(["pending_undo", "dispatching", "uncertain"]);

/** What a connection did when it left a draft. Its line stays, also when the draft is then read. */
export const WROTE_A_DRAFT = "Wrote a draft";

/**
 * What a connection did when its event is in the calendar, but its invites are not known to be
 * sent.
 */
const ADDED_ONLY = {
  sending: "Added an event, and is sending the invites",
  unsent: "Added an event, but the invites were not sent",
  uncertain: "Added an event, but the invites may not have been sent",
} as const;

/** What a connection did when it withdrew what it wrote. */
export const TOOK_BACK_A_MESSAGE = "Took back a message";

/** What a connection did when it changed a draft of its own. */
export const CHANGED_A_DRAFT = "Changed a draft";

/** What a connection did when it read a file that came with a message. */
export const READ_A_FILE = "Read this file";

/** What is always about another message, also when that has the same title. */
const ALWAYS_ITS_OWN_LINE = new Set([WROTE_A_DRAFT, CHANGED_A_DRAFT, TOOK_BACK_A_MESSAGE]);

/** How the line of an empty list starts. It is not kept, so that it takes the place of nothing. */
const EMPTY_LIST = "Looked at 0 ";

/** What a connection did when it queued something by itself, until it is known what became of it. */
export function describeSending(
  what: "reply" | "message" | "reaction",
  receivers?: string,
): string {
  return receivers === undefined ? `Sent a ${what}` : `Sent a ${what} to ${receivers}`;
}

/** What a connection did, and with what: the item it opened, the list it saw or its search. */
export interface AgentUse {
  readonly title: string;
  readonly description: string;
  readonly section?: AgentActivityView["targetSection"] | undefined;
  readonly accountId?: string | undefined;
  readonly inboxId?: string | undefined;
  readonly channelId?: string | undefined;
  /** The message in the outbox this put there. The line has its id, to say what became of it. */
  readonly outboxId?: string | undefined;
}

interface LatestActivityRow {
  readonly id: string;
  readonly title: string | null;
  readonly description: string;
  readonly target_section: string;
  readonly target_inbox_id: string | null;
  readonly target_channel_id: string | null;
}

/**
 * Whether a connection did the same thing again, so that its last line can say so. An item or a
 * chat is the same one with more in it, but not a file that came with it. A list or a search with
 * another sentence showed something else.
 */
function isRepeat(latest: LatestActivityRow, use: AgentUse): boolean {
  const hasTarget = use.inboxId !== undefined || use.channelId !== undefined;
  return (
    !ALWAYS_ITS_OWN_LINE.has(latest.description) &&
    (hasTarget || latest.description === use.description) &&
    (latest.description === READ_A_FILE) === (use.description === READ_A_FILE) &&
    latest.title === use.title &&
    latest.target_section === (use.section ?? "agents") &&
    latest.target_inbox_id === (use.inboxId ?? null) &&
    latest.target_channel_id === (use.channelId ?? null)
  );
}

function saveActivity(store: StoreDb, connectionId: string, use: AgentUse, nowMs: number): void {
  const latest = sqlGet<LatestActivityRow>(
    store.db,
    `SELECT id, title, description, target_section, target_inbox_id, target_channel_id
     FROM activity_log WHERE connection_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    connectionId,
  );
  const isReply = use.outboxId !== undefined || latest?.id.startsWith(OUTBOX_ID_PREFIX) === true;
  if (latest !== undefined && !isReply && isRepeat(latest, use)) {
    store.db
      .prepare(
        `UPDATE activity_log SET created_at = ?, description = ?, target_account_id = ? WHERE id = ?`,
      )
      .run(nowMs, use.description, use.accountId ?? null, latest.id);
    return;
  }
  store.db
    .prepare(
      `INSERT INTO activity_log(
         id, connection_id, title, description, time_label, target_section, target_account_id,
         target_inbox_id, target_channel_id, created_at
       ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
    )
    .run(
      use.outboxId ?? `act-${NodeCrypto.randomUUID()}`,
      connectionId,
      use.title,
      use.description,
      use.section ?? "agents",
      use.accountId ?? null,
      use.inboxId ?? null,
      use.channelId ?? null,
      nowMs,
    );
  store.db
    .prepare(
      `DELETE FROM activity_log WHERE connection_id = ? AND id NOT IN (
         SELECT id FROM activity_log WHERE connection_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${String(KEPT_PER_CONNECTION)}
       )`,
    )
    .run(connectionId, connectionId);
}

/** Notes that a connection was just used, without failing its request when that cannot be saved. */
export function recordAgentUse(store: StoreDb, connectionId: string, use?: AgentUse): void {
  const nowMs = Date.now();
  try {
    store.transaction(() => {
      store.db
        .prepare(`UPDATE connections SET last_active = ? WHERE id = ?`)
        .run(String(nowMs), connectionId);
      if (use !== undefined && !use.description.startsWith(EMPTY_LIST)) {
        saveActivity(store, connectionId, use, nowMs);
      }
    });
    store.bumpRevision();
  } catch (cause) {
    process.stderr.write(`[airdustd] could not save agent activity: ${String(cause)}\n`);
  }
}

interface OutcomeRow {
  readonly id: string;
  readonly description: string;
  readonly outbox_state: string | null;
  readonly sent_by_agent: number | null;
  /** Whether it is an event that is in the calendar already. */
  readonly is_made: number | null;
  /** Whether it is an event that nobody is invited to. */
  readonly is_guestless: number | null;
  /** Whether it was given up, or tried again, while its invites may have gone out. */
  readonly is_doubtful: number | null;
}

function readLookKind(description: string): "read" | "file" | "list" | "search" {
  if (description === READ_A_FILE) return "file";
  if (description.startsWith("Searched")) return "search";
  return description.startsWith("Read") ? "read" : "list";
}

/** Whether it is an event that is in the calendar, with no invites that still have to go out. */
const isAddedWithoutGuests = (row: OutcomeRow): boolean =>
  row.is_made === 1 && row.is_guestless === 1;

/**
 * Tells what a line is about, with what became of a reply that a connection queued by itself. One
 * that was stopped, or that the person sent after all, is a draft. An event that is in the calendar
 * already never is, whatever became of its invites.
 */
function readKind(row: OutcomeRow): AgentActivityView["kind"] {
  if (row.outbox_state === null) {
    if (row.description === TOOK_BACK_A_MESSAGE) return "withdrawn";
    if ([WROTE_A_DRAFT, CHANGED_A_DRAFT].includes(row.description)) return "draft";
    if (row.id.startsWith(OUTBOX_ID_PREFIX)) return "sent";
    return readLookKind(row.description);
  }
  if (row.sent_by_agent !== 1 && row.is_made !== 1) return "draft";
  if (row.outbox_state === "confirmed" || isAddedWithoutGuests(row)) return "sent";
  if (UNDERWAY.has(row.outbox_state)) return "sending";
  return row.is_made === 1 ? "sent" : "draft";
}

const describeUnderway = (description: string): string =>
  description.replace(/^Sent/, "Is sending").replace(/^Added/, "Is adding");

/** Says how far an event is that the calendar has already, while its invites are not known to be. */
function describeAdded({ outbox_state: state, is_doubtful: isDoubtful }: OutcomeRow): string {
  if (state === "pending_undo" || state === "dispatching") return ADDED_ONLY.sending;
  return state === "uncertain" || isDoubtful === 1 ? ADDED_ONLY.uncertain : ADDED_ONLY.unsent;
}

function describeOutcome(row: OutcomeRow): string {
  const kind = readKind(row);
  if (row.description === CHANGED_A_DRAFT) return CHANGED_A_DRAFT;
  if (kind === "draft") return WROTE_A_DRAFT;
  if (isAddedWithoutGuests(row)) return row.description;
  if (row.is_made === 1 && row.outbox_state !== "confirmed") return describeAdded(row);
  return kind === "sending" ? describeUnderway(row.description) : row.description;
}

/** What a line opens. For a reply that became a draft, that is the draft. */
function readTarget(
  row: OutcomeRow & {
    readonly target_section: string;
    readonly target_inbox_id: string | null;
    readonly target_channel_id: string | null;
    readonly draft_inbox_id: string | null;
  },
): Pick<AgentActivityView, "targetSection" | "targetInboxId" | "targetChannelId"> {
  if (row.draft_inbox_id !== null && readKind(row) === "draft") {
    return { targetSection: "inbox", targetInboxId: row.draft_inbox_id };
  }
  return {
    targetSection: row.target_section as AgentActivityView["targetSection"],
    targetInboxId: row.target_inbox_id ?? undefined,
    targetChannelId: row.target_channel_id ?? undefined,
  };
}

/** Lists the most recent things a connection did, without the lists that were empty. */
export function queryAgentActivity(
  db: DatabaseSync,
  connectionId: string,
): Array<AgentActivityView> {
  return sqlAll<{
    readonly id: string;
    readonly title: string | null;
    readonly description: string;
    readonly source: AgentActivityView["source"] | null;
    readonly created_at: number;
    readonly target_section: string;
    readonly target_inbox_id: string | null;
    readonly target_channel_id: string | null;
    readonly outbox_state: string | null;
    readonly sent_by_agent: number | null;
    readonly is_made: number | null;
    readonly is_guestless: number | null;
    readonly is_doubtful: number | null;
    readonly draft_inbox_id: string | null;
  }>(
    db,
    `SELECT l.id, l.title, l.description, a.source, l.created_at, l.target_section, l.target_inbox_id,
            l.target_channel_id, o.state AS outbox_state,
            o.payload_json ->> '$.sentByAgent' AS sent_by_agent,
            o.payload_json ->> '$.made' IS NOT NULL AS is_made,
            o.kind IN ('${CALENDAR_EVENT_KIND}', '${CALENDAR_CHANGE_KIND}') AS is_guestless,
            (o.payload_json ->> '$.heldAs' IS 'uncertain'
              OR o.payload_json ->> '$.mayHaveBeenSent' IS 1) AS is_doubtful,
            o.payload_json ->> '$.inboxId' AS draft_inbox_id
     FROM activity_log l LEFT JOIN accounts a ON a.id = l.target_account_id
     LEFT JOIN outbox o ON o.id = l.id
     WHERE l.connection_id = ? AND l.description NOT LIKE '${EMPTY_LIST}%'
     ORDER BY l.created_at DESC, l.rowid DESC LIMIT ${String(SHOWN_PER_CONNECTION)}`,
    connectionId,
  ).map((row) => ({
    id: row.id,
    kind: readKind(row),
    title: row.title ?? undefined,
    description: describeOutcome(row),
    source: row.source ?? undefined,
    at: row.created_at,
    ...readTarget(row),
  }));
}
