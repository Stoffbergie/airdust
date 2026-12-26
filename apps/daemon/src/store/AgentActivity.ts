// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { AgentActivityView } from "@airdust/contracts";

import { sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const KEPT_PER_CONNECTION = 200;
const SHOWN_PER_CONNECTION = 12;

/** What a connection did when it left a draft. Its line stays, also when the draft is then read. */
export const WROTE_A_DRAFT = "Wrote a draft";

/** What a connection did, and with what: the item it opened, the list it saw or its search. */
export interface AgentUse {
  readonly title: string;
  readonly description: string;
  readonly section?: AgentActivityView["targetSection"] | undefined;
  readonly accountId?: string | undefined;
  readonly inboxId?: string | undefined;
  readonly channelId?: string | undefined;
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
 * chat is the same one with more in it. A list or a search with another sentence showed something
 * else.
 */
function isRepeat(latest: LatestActivityRow, use: AgentUse): boolean {
  const hasTarget = use.inboxId !== undefined || use.channelId !== undefined;
  return (
    latest.description !== WROTE_A_DRAFT &&
    (hasTarget || latest.description === use.description) &&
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
  if (latest !== undefined && isRepeat(latest, use)) {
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
      `act-${NodeCrypto.randomUUID()}`,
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
      if (use !== undefined) {
        saveActivity(store, connectionId, use, nowMs);
      }
    });
    store.bumpRevision();
  } catch (cause) {
    process.stderr.write(`[airdustd] could not save agent activity: ${String(cause)}\n`);
  }
}

/** Lists the most recent things a connection did. */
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
  }>(
    db,
    `SELECT l.id, l.title, l.description, a.source, l.created_at, l.target_section, l.target_inbox_id,
            l.target_channel_id
     FROM activity_log l LEFT JOIN accounts a ON a.id = l.target_account_id
     WHERE l.connection_id = ? ORDER BY l.created_at DESC, l.rowid DESC LIMIT ${String(SHOWN_PER_CONNECTION)}`,
    connectionId,
  ).map((row) => ({
    id: row.id,
    title: row.title ?? undefined,
    description: row.description,
    source: row.source ?? undefined,
    at: row.created_at,
    targetSection: row.target_section as AgentActivityView["targetSection"],
    targetInboxId: row.target_inbox_id ?? undefined,
    targetChannelId: row.target_channel_id ?? undefined,
  }));
}
