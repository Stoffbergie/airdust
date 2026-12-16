// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { AgentScopeView, ConfiguredSourceId, SourceConfigMap } from "@airdust/contracts";

import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { hashBearerToken, type StoreDb } from "./StoreDb.ts";

interface ConnAuthRow {
  readonly id: string;
  readonly token_hash: string;
  readonly account_ids_json: string;
  readonly groups_json: string;
  readonly send_policy: string;
  readonly scopes_json: string;
  readonly revoked: number;
  readonly auth_generation: number;
}

function loadConnectionRow(store: StoreDb, agentId: string): ConnAuthRow | undefined {
  return sqlGet<ConnAuthRow>(
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, scopes_json, revoked, auth_generation
     FROM connections WHERE id = ?`,
    agentId,
  );
}

/** Toggles one non-locked, non-pending scope on an agent connection and re-signs the full MAC. */
export function toggleAgentScope(
  store: StoreDb,
  options: { readonly agentId: string; readonly scopeId: string },
): void {
  const row = loadConnectionRow(store, options.agentId);
  if (row === undefined) return;
  const parsed = parseJsonSafe<Array<AgentScopeView>>(row.scopes_json, []);
  const target = parsed.find((s) => s.id === options.scopeId);
  if (target === undefined || target.privateLocked === true || target.pendingRequest === true) {
    throw new Error("Protected or pending scope cannot be toggled directly");
  }
  const scopes = parsed.map((s) => (s.id === options.scopeId ? { ...s, enabled: !s.enabled } : s));
  const nextGen = row.auth_generation + 1;
  const accountIdsJson = JSON.stringify(scopes.filter((s) => s.enabled).map((s) => s.accountId));
  const mac = store.signConnectionRecord({
    id: row.id,
    authGeneration: nextGen,
    revoked: row.revoked,
    tokenHash: row.token_hash,
    accountIdsJson,
    groupsJson: row.groups_json,
    sendPolicy: row.send_policy,
  });
  store.db
    .prepare(
      `UPDATE connections SET scopes_json = ?, account_ids_json = ?, auth_generation = ?, mac = ? WHERE id = ?`,
    )
    .run(JSON.stringify(scopes), accountIdsJson, nextGen, mac, options.agentId);
  store.bumpRevision();
}

/** Revokes or restores an agent connection, bumping `auth_generation` and re-signing the full MAC. */
export function setAgentRevoked(
  store: StoreDb,
  options: { readonly agentId: string; readonly revoked: boolean },
): void {
  const row = loadConnectionRow(store, options.agentId);
  if (row === undefined) return;
  const nextGen = row.auth_generation + 1;
  const nextRevoked = options.revoked ? 1 : 0;
  const mac = store.signConnectionRecord({
    id: row.id,
    authGeneration: nextGen,
    revoked: nextRevoked,
    tokenHash: row.token_hash,
    accountIdsJson: row.account_ids_json,
    groupsJson: row.groups_json,
    sendPolicy: row.send_policy,
  });
  store.db
    .prepare(`UPDATE connections SET revoked = ?, auth_generation = ?, mac = ? WHERE id = ?`)
    .run(nextRevoked, nextGen, mac, options.agentId);
  store.bumpRevision();
}

/** Approves a pending agent scope request with full MAC re-signing. */
export function approvePendingAgentScope(store: StoreDb, agentId: string): void {
  const row = loadConnectionRow(store, agentId);
  if (row === undefined) return;
  const scopes = parseJsonSafe<Array<AgentScopeView>>(row.scopes_json, []).map((s) =>
    s.pendingRequest === true
      ? { ...s, enabled: true, accessLabel: "Read only", pendingRequest: false }
      : s,
  );
  const nextGen = row.auth_generation + 1;
  const accountIdsJson = JSON.stringify(scopes.filter((s) => s.enabled).map((s) => s.accountId));
  const mac = store.signConnectionRecord({
    id: row.id,
    authGeneration: nextGen,
    revoked: row.revoked,
    tokenHash: row.token_hash,
    accountIdsJson,
    groupsJson: row.groups_json,
    sendPolicy: row.send_policy,
  });
  store.db
    .prepare(
      `UPDATE connections
       SET scopes_json = ?, account_ids_json = ?, status_badge = NULL, last_active = 'Now',
           auth_generation = ?, mac = ?
       WHERE id = ?`,
    )
    .run(JSON.stringify(scopes), accountIdsJson, nextGen, mac, agentId);
  store.bumpRevision();
}

function buildScopesFromAccounts(
  store: StoreDb,
  id: string,
  accountIds: ReadonlyArray<string>,
): Array<AgentScopeView> {
  const accounts = sqlAll<{
    readonly id: string;
    readonly source: string;
    readonly display_name: string;
    readonly address: string;
    readonly is_personal: number;
  }>(
    store.db,
    `SELECT id, source, display_name, address, is_personal FROM accounts WHERE enabled = 1 ORDER BY seq ASC`,
  );
  const explicitSet = new Set(accountIds);
  return accounts.map((acc, idx) => {
    const isPersonal = acc.is_personal === 1;
    let accessLabel = "Read only";
    if (isPersonal) accessLabel = "Private";
    else if (acc.source === "mail") accessLabel = "Read & draft";
    return {
      id: `${id}-s${String(idx)}`,
      accountId: acc.id,
      primary: acc.address || acc.display_name,
      sourceKind: isPersonal ? `Personal ${acc.source}` : acc.display_name,
      accessLabel,
      enabled: !isPersonal && explicitSet.has(acc.id),
      privateLocked: isPersonal ? true : undefined,
    };
  });
}

/** Mints a new HMAC-signed local agent connection and returns its one-time bearer token. */
export function connectNewAgent(
  store: StoreDb,
  options: {
    readonly clientLabel: string;
    readonly accountIds: ReadonlyArray<string>;
  },
): { readonly agentId: string; readonly token: string } {
  const id = `agent-${NodeCrypto.randomUUID().slice(0, 6)}`;
  const scopes = buildScopesFromAccounts(store, id, options.accountIds);
  const accountIdsJson = JSON.stringify(scopes.filter((s) => s.enabled).map((s) => s.accountId));
  const rawToken = `ad_${NodeCrypto.randomBytes(24).toString("hex")}`;
  const tokenHash = hashBearerToken(rawToken);
  const groupsJson = '["read","draft"]';
  const sendPolicy = "known-only";
  const mac = store.signConnectionRecord({
    id,
    authGeneration: 1,
    revoked: 0,
    tokenHash,
    accountIdsJson,
    groupsJson,
    sendPolicy,
  });

  store.db
    .prepare(
      `INSERT INTO connections(
         id, name, client, token_hash, account_ids_json, groups_json, send_policy, scopes_json,
         last_active, revoked, auth_generation, approved_date, can_text, cannot_text, mac, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Just now', 0, 1, 'Approved locally · Today',
         'Read enabled local sources and prepare draft replies for your review',
         'Send messages on its own, change calendar events, or read private accounts', ?, ?)`,
    )
    .run(
      id,
      `${options.clientLabel} workspace`,
      options.clientLabel,
      tokenHash,
      accountIdsJson,
      groupsJson,
      sendPolicy,
      JSON.stringify(scopes),
      mac,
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
  }
}

/** Updates one specific account's enabled flag, label, or personal classification. */
export function updateAccountSettings(
  store: StoreDb,
  input: {
    readonly accountId: string;
    readonly enabled?: boolean | undefined;
    readonly label?: string | undefined;
    readonly isPersonal?: boolean | undefined;
  },
): void {
  const existing = sqlGet<{
    readonly enabled: number;
    readonly label: string;
    readonly is_personal: number;
  }>(store.db, `SELECT enabled, label, is_personal FROM accounts WHERE id = ?`, input.accountId);
  if (existing === undefined) {
    return;
  }
  let nextEnabled = existing.enabled;
  if (input.enabled !== undefined) nextEnabled = input.enabled ? 1 : 0;
  const nextLabel =
    (input.label !== undefined ? input.label.trim() : existing.label) || existing.label;
  let nextPersonal = existing.is_personal;
  if (input.isPersonal !== undefined) nextPersonal = input.isPersonal ? 1 : 0;
  store.db
    .prepare(`UPDATE accounts SET enabled = ?, label = ?, is_personal = ? WHERE id = ?`)
    .run(nextEnabled, nextLabel, nextPersonal, input.accountId);
  if (nextLabel !== existing.label) {
    store.db
      .prepare(`UPDATE inbox_items SET account_label = ? WHERE account_id = ?`)
      .run(nextLabel, input.accountId);
  }
  store.bumpRevision();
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
    store.db
      .prepare(`UPDATE accounts SET enabled = ? WHERE source = 'slack'`)
      .run(next.slack.connected ? 1 : 0);
    applyChannelToggles(store, [
      ["slack-engineering", next.slack.connected && next.slack.channels.engineering],
      ["slack-design", next.slack.connected && next.slack.channels.design],
    ]);
  }
  store.bumpRevision();
}
