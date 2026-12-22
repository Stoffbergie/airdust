import type { DatabaseSync } from "node:sqlite";

import type { AgentActivityView, AgentConnectionView } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** One enabled account a connection can be given access to. */
export interface GrantableAccount {
  readonly id: string;
  readonly name: string;
  readonly isPrivate: boolean;
}

/** The columns of a connection that its signature covers. */
export interface SignedConnectionRow {
  readonly id: string;
  readonly token_hash: string;
  readonly account_ids_json: string;
  readonly groups_json: string;
  readonly send_policy: string;
  readonly revoked: number;
  readonly auth_generation: number;
  readonly mac: string;
}

/** Maps a stored connection to the record that gets signed. */
export function toMacRecord(row: SignedConnectionRow) {
  return {
    id: row.id,
    tokenHash: row.token_hash,
    accountIdsJson: row.account_ids_json,
    groupsJson: row.groups_json,
    sendPolicy: row.send_policy,
    revoked: row.revoked,
    authGeneration: row.auth_generation,
  };
}

/**
 * False when a connection was changed by anything other than Airdust, so nothing in it can be
 * trusted.
 */
export function hasValidSignature(store: StoreDb, row: SignedConnectionRow): boolean {
  return store.verifyConnectionRecord(toMacRecord(row), row.mac);
}

function nameGrantableAccount(row: {
  readonly source: string;
  readonly display_name: string;
  readonly label: string;
  readonly address: string;
}): string {
  if (row.source === "calendar") {
    const owner = row.label === row.display_name ? "" : ` (${row.label})`;
    return `calendar ${row.display_name}${owner}`;
  }
  if (row.source === "teams") return `Teams ${row.address || row.display_name}`;
  if (row.source === "slack") return `Slack ${row.display_name}`;
  return row.address || row.display_name;
}

/** Lists enabled accounts, leaving out stand-in rows for chat apps that are still locked. */
export function queryGrantableAccounts(db: DatabaseSync): Array<GrantableAccount> {
  const rows = sqlAll<{
    readonly id: string;
    readonly source: string;
    readonly display_name: string;
    readonly label: string;
    readonly address: string;
    readonly is_personal: number;
  }>(
    db,
    `SELECT id, source, display_name, label, address, is_personal FROM accounts WHERE enabled = 1 ORDER BY seq ASC`,
  );
  return rows
    .filter((row) => !isPlaceholderAccount(row.id))
    .map((row) => ({
      id: row.id,
      name: nameGrantableAccount(row),
      isPrivate: row.is_personal === 1,
    }));
}

function summarizeAgentStatus(client: string, revoked: boolean, accountCount: number): string {
  if (revoked) {
    return "Access revoked";
  }
  if (accountCount === 0) {
    return "No accounts";
  }
  return `${client} · ${String(accountCount)} ${accountCount === 1 ? "account" : "accounts"}`;
}

function queryAgentActivity(db: DatabaseSync, connectionId: string): Array<AgentActivityView> {
  const actRows = sqlAll<{
    readonly id: string;
    readonly description: string;
    readonly time_label: string;
    readonly duration_ms: number | null;
    readonly target_section: string;
    readonly target_inbox_id: string | null;
    readonly target_channel_id: string | null;
  }>(
    db,
    `SELECT id, description, time_label, duration_ms, target_section, target_inbox_id, target_channel_id
     FROM activity_log WHERE connection_id = ? ORDER BY created_at DESC LIMIT 12`,
    connectionId,
  );
  return actRows.map((a) => ({
    id: a.id,
    description: a.description,
    time: a.time_label,
    durationMs: a.duration_ms ?? undefined,
    targetSection: a.target_section as AgentActivityView["targetSection"],
    targetInboxId: a.target_inbox_id ?? undefined,
    targetChannelId: a.target_channel_id ?? undefined,
  }));
}

/** Reads MAC-signed agent connections and their recent audit trail. */
export function queryAgents(store: StoreDb): Array<AgentConnectionView> {
  const { db } = store;
  const rows = sqlAll<
    SignedConnectionRow & {
      readonly name: string;
      readonly client: string;
      readonly last_active: string | null;
      readonly approved_date: string;
    }
  >(
    db,
    `SELECT id, name, client, token_hash, account_ids_json, groups_json, send_policy, last_active,
            revoked, auth_generation, mac, approved_date
     FROM connections ORDER BY created_at DESC`,
  );

  const available = new Set(queryGrantableAccounts(db).map((acc) => acc.id));
  return rows.map((r) => {
    const isAltered = !hasValidSignature(store, r);
    const accountIds = isAltered ? [] : (JSON.parse(r.account_ids_json) as Array<string>);
    const readableCount = accountIds.filter((id) => available.has(id)).length;
    return {
      id: r.id,
      name: r.name,
      client: r.client,
      summary: isAltered
        ? "Changed outside Airdust"
        : summarizeAgentStatus(r.client, r.revoked === 1, readableCount),
      lastActive: r.last_active ?? undefined,
      revoked: r.revoked === 1,
      isAltered,
      authGeneration: r.auth_generation,
      approvedDate: r.approved_date,
      accountIds,
      activity: queryAgentActivity(db, r.id),
    };
  });
}
