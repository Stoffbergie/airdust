// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type {
  AgentChange,
  AgentRights,
  ConfiguredSourceId,
  SourceConfigMap,
  SourceConfigPatch,
} from "@airdust/contracts";
import {
  canWriteIn,
  changeAgentRights,
  NO_RIGHTS,
  toAgentGroups,
  withoutLooseRights,
} from "@airdust/shared/agents/agentRights";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { hashBearerToken, type StoreDb } from "../../../store/StoreDb.ts";
import {
  applySourceSideEffects,
  mergeSourceSection,
} from "../../accounts/store/SourceConfigSideEffects.ts";
import { writeSourceConfigs } from "../../accounts/store/SourceSwitches.ts";
import { takeBackAgentReplies } from "../../outbox/takeBackReplies.ts";
import {
  hasValidSignature,
  queryGrantableAccounts,
  readSignedRights,
  requireGrantableAccounts,
  type SignedConnectionRow,
  toMacRecord,
} from "./AgentConnectionQueries.ts";
import { querySourceConfigs } from "./drafts/AgentDraftQueries.ts";

interface NamedConnectionRow extends SignedConnectionRow {
  readonly name: string;
}

function loadConnectionRow(store: StoreDb, agentId: string): NamedConnectionRow {
  store.requireMacSecret();
  const row = sqlGet<NamedConnectionRow>(
    store.db,
    `SELECT id, name, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE id = ?`,
    agentId,
  );
  if (row === undefined) {
    throw new KnownFailure("This connection no longer exists");
  }
  return row;
}

/**
 * Said who a connection could answer by itself. It decides nothing any more, but signatures cover
 * it, and an older version reads this as its narrowest choice.
 */
const UNUSED_SEND_POLICY = "known-only";

function toSignedColumns(rights: AgentRights) {
  return {
    account_ids_json: JSON.stringify(rights.read),
    groups_json: JSON.stringify(toAgentGroups(rights)),
  };
}

function saveSignedConnection(
  store: StoreDb,
  row: SignedConnectionRow,
  change: { readonly rights?: AgentRights; readonly revoked?: boolean },
): void {
  if (!hasValidSignature(store, row)) {
    throw new KnownFailure(
      "This connection was changed outside Airdust. Connect the assistant again.",
    );
  }
  const next: SignedConnectionRow = {
    ...row,
    ...(change.rights === undefined ? {} : toSignedColumns(change.rights)),
    revoked: change.revoked === undefined ? row.revoked : Number(change.revoked),
    auth_generation: row.auth_generation + 1,
  };
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE connections SET account_ids_json = ?, groups_json = ?, send_policy = ?, revoked = ?,
         auth_generation = ?, mac = ? WHERE id = ?`,
      )
      .run(
        next.account_ids_json,
        next.groups_json,
        next.send_policy,
        next.revoked,
        next.auth_generation,
        store.signConnectionRecord(toMacRecord(next)),
        row.id,
      );
    takeBackAgentReplies(store);
  });
  store.bumpRevision();
}

/** Tells which accounts that are switched on a connection could write in and send from. */
function readAnswerableAccounts(store: StoreDb): (accountId: string) => boolean {
  const answerable = queryGrantableAccounts(store.db).filter(canWriteIn);
  const ids = new Set(answerable.map(({ id }) => id));
  return (accountId) => ids.has(accountId);
}

/** Works out what a change to a connection comes to, without making it. */
export function planAgentChange(
  store: StoreDb,
  agentId: string,
  change: AgentChange,
): {
  readonly row: NamedConnectionRow;
  readonly before: AgentRights;
  readonly after: AgentRights;
} {
  const row = loadConnectionRow(store, agentId);
  const before = readSignedRights(row);
  if ("accountIds" in change && change.accountIds?.length === 0) {
    throw new KnownFailure("Choose an account first");
  }
  if ("right" in change && change.enabled) requireGrantableAccounts(store.db, change.accountIds);
  if ("level" in change) {
    const added = (change.accountIds ?? []).filter((id) => !before.read.includes(id));
    if (added.length > 0) requireGrantableAccounts(store.db, added);
  }
  const after = changeAgentRights(before, change, readAnswerableAccounts(store));
  if ("level" in change && after[change.level].length === 0 && change.level !== "read") {
    throw new KnownFailure("Switch on an account it can write in first");
  }
  return { row, before, after };
}

/** Changes what a connection may do and signs it again. */
export function changeAgent(store: StoreDb, agentId: string, change: AgentChange): void {
  const { row, after } = planAgentChange(store, agentId, change);
  saveSignedConnection(store, row, { rights: after });
}

/** Revokes or restores a connection. An altered connection can be revoked but never restored. */
export function setAgentRevoked(
  store: StoreDb,
  options: { readonly agentId: string; readonly revoked: boolean },
): void {
  const row = loadConnectionRow(store, options.agentId);
  if (options.revoked && !hasValidSignature(store, row)) {
    store.db.prepare(`UPDATE connections SET revoked = 1, mac = '' WHERE id = ?`).run(row.id);
    takeBackAgentReplies(store);
    store.bumpRevision();
    return;
  }
  saveSignedConnection(store, row, { revoked: options.revoked });
}

/** Revokes every connection for good, so that none can be restored with any key. */
export function disconnectAllAgents(store: StoreDb): void {
  store.db.exec(`UPDATE connections SET revoked = 1, mac = ''`);
  takeBackAgentReplies(store);
  store.bumpRevision();
}

/** Forgets a revoked connection and its activity. */
export function removeAgent(store: StoreDb, agentId: string): void {
  store.transaction(() => {
    if (loadConnectionRow(store, agentId).revoked === 0) {
      throw new KnownFailure("Revoke this connection before removing it");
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

/**
 * The rights a connection gets of those asked for: what it had before, and more only in accounts
 * that are switched on.
 */
export function limitNewRights(
  store: StoreDb,
  wanted: AgentRights,
  before: AgentRights = NO_RIGHTS,
): AgentRights {
  const canAnswer = readAnswerableAccounts(store);
  const readable = [...before.read, ...queryGrantableAccounts(store.db).map(({ id }) => id)];
  return withoutLooseRights({
    read: readable.filter((id) => wanted.read.includes(id)),
    draft: wanted.draft.filter((id) => before.draft.includes(id) || canAnswer(id)),
    write: wanted.write.filter((id) => before.write.includes(id) || canAnswer(id)),
  });
}

/**
 * Works out what a connection may do once the owner agrees to more, without giving it. It keeps
 * what it has now, also when that changed since the owner opened the request.
 */
export function planAgentGrant(store: StoreDb, agentId: string, wanted: AgentRights) {
  const row = loadConnectionRow(store, agentId);
  if (row.revoked === 1) throw new KnownFailure("This connection was revoked");
  const before = readSignedRights(row);
  const together = {
    read: [...before.read, ...wanted.read],
    draft: [...before.draft, ...wanted.draft],
    write: [...before.write, ...wanted.write],
  };
  return { row, before, after: limitNewRights(store, together, before) };
}

/** Gives a connection the rights the owner agreed to and signs it again. */
export function grantAgentRights(store: StoreDb, agentId: string, wanted: AgentRights): void {
  const { row, after } = planAgentGrant(store, agentId, wanted);
  saveSignedConnection(store, row, { rights: after });
}

/** Makes a token that opens nothing until a connection is signed with its hash. */
export function mintAgentToken(): string {
  return `ad_${NodeCrypto.randomBytes(24).toString("hex")}`;
}

/** Mints a new HMAC-signed local agent connection and returns its one-time bearer token. */
export function connectNewAgent(
  store: StoreDb,
  options: { readonly clientLabel: string; readonly rights: AgentRights },
): { readonly agentId: string; readonly token: string } {
  const token = mintAgentToken();
  return { agentId: addAgent(store, { ...options, tokenHash: hashBearerToken(token) }), token };
}

/** Signs a new connection for whoever holds the token with this hash, and returns its id. */
export function addAgent(
  store: StoreDb,
  options: {
    readonly clientLabel: string;
    readonly rights: AgentRights;
    readonly tokenHash: string;
  },
): string {
  const id = `agent-${NodeCrypto.randomUUID().slice(0, 6)}`;
  const signed = toSignedColumns(limitNewRights(store, options.rights));
  const record = {
    id,
    tokenHash: options.tokenHash,
    accountIdsJson: signed.account_ids_json,
    groupsJson: signed.groups_json,
    sendPolicy: UNUSED_SEND_POLICY,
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
  return id;
}

/** Persists the changed source settings and updates account/channel inclusion in SQLite. */
export function saveSourceConfig<K extends ConfiguredSourceId>(
  store: StoreDb,
  sourceId: K,
  patch: SourceConfigPatch<K>,
  mode: "live" | "local-fixtures" = "local-fixtures",
): void {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw new Error(`Invalid source config patch for ${sourceId}`);
  }
  const existing = querySourceConfigs(store.db);
  const mergedSection = mergeSourceSection(existing[sourceId], patch);
  const next: SourceConfigMap = { ...existing, [sourceId]: mergedSection };
  writeSourceConfigs(store, next);
  applySourceSideEffects(store, { sourceId, patch, existing, next, mode });
  store.bumpRevision();
}
