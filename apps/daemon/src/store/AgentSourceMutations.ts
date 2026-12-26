// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { ConfiguredSourceId, SourceConfigMap } from "@airdust/contracts";

import {
  DRAFTING_GROUP,
  hasValidSignature,
  queryGrantableAccounts,
  requireGrantableAccounts,
  type SignedConnectionRow,
  toMacRecord,
} from "./AgentConnectionQueries.ts";
import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { hashBearerToken, type StoreDb } from "./StoreDb.ts";

function loadConnectionRow(store: StoreDb, agentId: string): SignedConnectionRow {
  store.requireMacSecret();
  const row = sqlGet<SignedConnectionRow>(
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE id = ?`,
    agentId,
  );
  if (row === undefined) {
    throw new Error("This connection no longer exists");
  }
  return row;
}

function saveSignedConnection(
  store: StoreDb,
  row: SignedConnectionRow,
  change: {
    readonly accountIds?: ReadonlyArray<string>;
    readonly groups?: ReadonlyArray<string>;
    readonly revoked?: boolean;
  },
): void {
  if (!hasValidSignature(store, row)) {
    throw new Error("This connection was changed outside Airdust. Connect the assistant again.");
  }
  const next: SignedConnectionRow = {
    ...row,
    account_ids_json:
      change.accountIds === undefined ? row.account_ids_json : JSON.stringify(change.accountIds),
    groups_json: change.groups === undefined ? row.groups_json : JSON.stringify(change.groups),
    revoked: change.revoked === undefined ? row.revoked : Number(change.revoked),
    auth_generation: row.auth_generation + 1,
  };
  store.db
    .prepare(
      `UPDATE connections SET account_ids_json = ?, groups_json = ?, revoked = ?, auth_generation = ?, mac = ? WHERE id = ?`,
    )
    .run(
      next.account_ids_json,
      next.groups_json,
      next.revoked,
      next.auth_generation,
      store.signConnectionRecord(toMacRecord(next)),
      row.id,
    );
  store.bumpRevision();
}

/** Gives or takes away accounts on a connection together and re-signs its account list. */
export function setAgentAccounts(
  store: StoreDb,
  options: {
    readonly agentId: string;
    readonly accountIds: ReadonlyArray<string>;
    readonly enabled: boolean;
  },
): void {
  if (options.accountIds.length === 0) throw new Error("Choose an account first");
  const row = loadConnectionRow(store, options.agentId);
  const others = parseJsonSafe<Array<string>>(row.account_ids_json, []).filter(
    (id) => !options.accountIds.includes(id),
  );
  if (!options.enabled) {
    saveSignedConnection(store, row, { accountIds: others });
    return;
  }
  const added = requireGrantableAccounts(store.db, options.accountIds).map((acc) => acc.id);
  saveSignedConnection(store, row, { accountIds: [...others, ...added] });
}

function buildGroups(canDraft: boolean): Array<string> {
  return canDraft ? ["read", DRAFTING_GROUP] : ["read"];
}

/** Lets a connection write drafts, or stops it, and re-signs it. */
export function setAgentDrafting(
  store: StoreDb,
  options: { readonly agentId: string; readonly canDraft: boolean },
): void {
  const row = loadConnectionRow(store, options.agentId);
  saveSignedConnection(store, row, { groups: buildGroups(options.canDraft) });
}

/** Revokes or restores a connection. An altered connection can be revoked but never restored. */
export function setAgentRevoked(
  store: StoreDb,
  options: { readonly agentId: string; readonly revoked: boolean },
): void {
  const row = loadConnectionRow(store, options.agentId);
  if (options.revoked && !hasValidSignature(store, row)) {
    store.db.prepare(`UPDATE connections SET revoked = 1, mac = '' WHERE id = ?`).run(row.id);
    store.bumpRevision();
    return;
  }
  saveSignedConnection(store, row, { revoked: options.revoked });
}

/** Revokes every connection for good, so that none can be restored with any key. */
export function disconnectAllAgents(store: StoreDb): void {
  store.db.exec(`UPDATE connections SET revoked = 1, mac = ''`);
  store.bumpRevision();
}

/** Forgets a revoked connection and its activity. */
export function removeAgent(store: StoreDb, agentId: string): void {
  store.transaction(() => {
    if (loadConnectionRow(store, agentId).revoked === 0) {
      throw new Error("Revoke this connection before removing it");
    }
    store.db.prepare(`DELETE FROM activity_log WHERE connection_id = ?`).run(agentId);
    store.db.prepare(`DELETE FROM connections WHERE id = ?`).run(agentId);
  });
  store.bumpRevision();
}

function nameNewConnection(store: StoreDb, clientLabel: string): string {
  const taken = new Set(
    sqlAll<{ readonly name: string }>(store.db, `SELECT name FROM connections`).map(
      (row) => row.name,
    ),
  );
  let name = clientLabel;
  for (let number = 2; taken.has(name); number += 1) {
    name = `${clientLabel} ${String(number)}`;
  }
  return name;
}

/** Mints a new HMAC-signed local agent connection and returns its one-time bearer token. */
export function connectNewAgent(
  store: StoreDb,
  options: {
    readonly clientLabel: string;
    readonly accountIds: ReadonlyArray<string>;
    readonly canDraft?: boolean | undefined;
  },
): { readonly agentId: string; readonly token: string } {
  const id = `agent-${NodeCrypto.randomUUID().slice(0, 6)}`;
  const rawToken = `ad_${NodeCrypto.randomBytes(24).toString("hex")}`;
  const requested = new Set(options.accountIds);
  const record = {
    id,
    tokenHash: hashBearerToken(rawToken),
    accountIdsJson: JSON.stringify(
      queryGrantableAccounts(store.db)
        .map((acc) => acc.id)
        .filter((accountId) => requested.has(accountId)),
    ),
    groupsJson: JSON.stringify(buildGroups(options.canDraft === true)),
    sendPolicy: "known-only",
    revoked: 0,
    authGeneration: 1,
  };
  store.db
    .prepare(
      `INSERT INTO connections(
         id, name, client, token_hash, account_ids_json, groups_json, send_policy,
         revoked, auth_generation, approved_date, can_text, cannot_text, mac, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, '', '', '', ?, ?)`,
    )
    .run(
      id,
      nameNewConnection(store, options.clientLabel),
      options.clientLabel,
      record.tokenHash,
      record.accountIdsJson,
      record.groupsJson,
      record.sendPolicy,
      store.signConnectionRecord(record),
      Date.now(),
    );
  store.bumpRevision();
  return { agentId: id, token: rawToken };
}

function applyChannelToggles(
  store: StoreDb,
  entries: ReadonlyArray<readonly [string, boolean]>,
): void {
  const stmt = store.db.prepare(`UPDATE containers SET is_included = ? WHERE id = ?`);
  for (const [id, enabled] of entries) {
    stmt.run(enabled ? 1 : 0, id);
  }
}

/** Drops what the mail sync noted by itself, not the user, to keep a conversation in the inbox. */
function forgetKeptOpenMail(store: StoreDb): void {
  store.db
    .prepare(
      `DELETE FROM local_triage_intent
       WHERE inbox_id LIKE 'mail:%' AND state = 'open' AND updated_at = seen_arrived_at
         AND unread_override IS NULL AND flagged_override IS NULL`,
    )
    .run();
}

function applyMailConfigChanges(
  store: StoreDb,
  nextMail: SourceConfigMap["mail"],
  startModeChanged: boolean,
  applyLegacyAccountBuckets: boolean,
): void {
  if (applyLegacyAccountBuckets) {
    const workMarkedPersonal = nextMail.workLabel.trim().toLowerCase() === "personal";
    store.db
      .prepare(
        `UPDATE accounts SET enabled = ?, label = ?, is_personal = ? WHERE source = 'mail' AND is_personal = 0`,
      )
      .run(nextMail.workEnabled ? 1 : 0, nextMail.workLabel, workMarkedPersonal ? 1 : 0);
    store.db
      .prepare(
        `UPDATE accounts SET enabled = ?, label = ? WHERE source = 'mail' AND is_personal = 1`,
      )
      .run(nextMail.personalEnabled ? 1 : 0, nextMail.personalLabel);
  }
  if (startModeChanged && nextMail.startMode === "zero") {
    store.db
      .prepare(
        `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
         VALUES ('mail:config', 'start_cutoff', ?, ?)
         ON CONFLICT(account_id, container_id) DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
      )
      .run(String(Date.now()), Date.now());
    forgetKeptOpenMail(store);
  }
}

/** Persists validated source configuration and updates account/channel inclusion in SQLite. */
export function saveSourceConfig<K extends ConfiguredSourceId>(
  store: StoreDb,
  sourceId: K,
  patch: SourceConfigMap[K],
  mode: "live" | "local-fixtures" = "local-fixtures",
): void {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw new Error(`Invalid source config patch for ${sourceId}`);
  }
  const existing = querySourceConfigs(store.db);
  const mergedSection = { ...existing[sourceId], ...patch };
  const next: SourceConfigMap = { ...existing, [sourceId]: mergedSection };
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at) VALUES ('default', ?, ?)
       ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    )
    .run(JSON.stringify(next), Date.now());

  if (sourceId === "mail") {
    applyMailConfigChanges(
      store,
      next.mail,
      existing.mail.startMode !== next.mail.startMode,
      mode === "local-fixtures",
    );
  } else if (sourceId === "teams") {
    applyChannelToggles(store, [
      ["product-launch", next.teams.channels.launch],
      ["architecture", next.teams.channels.arch],
      ["design-crit", next.teams.channels.crit],
      ["release-ops", next.teams.channels.ops],
    ]);
  } else if (sourceId === "slack") {
    if (mode === "local-fixtures") {
      store.db
        .prepare(`UPDATE accounts SET enabled = ? WHERE source = 'slack'`)
        .run(next.slack.connected ? 1 : 0);
    }
    applyChannelToggles(store, [
      ["slack-engineering", next.slack.connected && next.slack.channels.engineering],
      ["slack-design", next.slack.connected && next.slack.channels.design],
    ]);
  }
  store.bumpRevision();
}
