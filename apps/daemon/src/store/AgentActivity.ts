// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { AgentActivityView } from "@airdust/contracts";

import { sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const KEPT_PER_CONNECTION = 200;
const SHOWN_PER_CONNECTION = 12;

/** What a connection did, with the item it opened when it opened one. */
export interface AgentUse {
  readonly description: string;
  readonly section?: AgentActivityView["targetSection"] | undefined;
  readonly accountId?: string | undefined;
  readonly inboxId?: string | undefined;
  readonly channelId?: string | undefined;
}

function saveActivity(store: StoreDb, connectionId: string, use: AgentUse, nowMs: number): void {
  const latest = sqlGet<{
    readonly id: string;
    readonly description: string;
    readonly target_inbox_id: string | null;
    readonly target_channel_id: string | null;
  }>(
    store.db,
    `SELECT id, description, target_inbox_id, target_channel_id
     FROM activity_log WHERE connection_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    connectionId,
  );
  const isRepeat =
    latest?.description === use.description &&
    latest.target_inbox_id === (use.inboxId ?? null) &&
    latest.target_channel_id === (use.channelId ?? null);
  if (isRepeat) {
    store.db
      .prepare(`UPDATE activity_log SET created_at = ?, target_account_id = ? WHERE id = ?`)
      .run(nowMs, use.accountId ?? null, latest.id);
    return;
  }
  store.db
    .prepare(
      `INSERT INTO activity_log(
         id, connection_id, description, time_label, target_section, target_account_id, target_inbox_id,
         target_channel_id, created_at
       ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?)`,
    )
    .run(
      `act-${NodeCrypto.randomUUID()}`,
      connectionId,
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

/** Lists the most recent things a connection read. */
export function queryAgentActivity(
  db: DatabaseSync,
  connectionId: string,
): Array<AgentActivityView> {
  return sqlAll<{
    readonly id: string;
    readonly description: string;
    readonly created_at: number;
    readonly target_section: string;
    readonly target_inbox_id: string | null;
    readonly target_channel_id: string | null;
  }>(
    db,
    `SELECT id, description, created_at, target_section, target_inbox_id, target_channel_id
     FROM activity_log WHERE connection_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${String(SHOWN_PER_CONNECTION)}`,
    connectionId,
  ).map((row) => ({
    id: row.id,
    description: row.description,
    at: row.created_at,
    targetSection: row.target_section as AgentActivityView["targetSection"],
    targetInboxId: row.target_inbox_id ?? undefined,
    targetChannelId: row.target_channel_id ?? undefined,
  }));
}
