import type { DatabaseSync } from "node:sqlite";

import type { AgentConnectionView, AgentLevel, AgentRights, SourceKind } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accounts/accountKey";
import {
  levelInAccount,
  levelOf,
  NO_RIGHTS,
  parseAgentRights,
  withoutLooseRights,
} from "@airdust/shared/agents/agentRights";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { queryAgentActivity } from "./AgentActivity.ts";
import { parseStoredIcon, readSuggestedIcon } from "./AgentIcons.ts";

/** One account a connection can hold access to. */
export interface GrantableAccount {
  readonly id: string;
  readonly name: string;
  /** Not known for an account that is no longer set up. */
  readonly source?: SourceKind | undefined;
  /** The two parts of the name of a calendar, and no owner where that says the same. */
  readonly calendar?: { readonly name: string; readonly owner: string } | undefined;
  readonly isPrivate: boolean;
  /** Whether it is a calendar that Apple Calendar allows no changes to. */
  readonly readOnly: boolean;
  readonly state: "on" | "off" | "gone";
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

/** Reads what a connection may do. Only to be trusted when its signature is valid. */
export function readSignedRights(
  row: Pick<SignedConnectionRow, "account_ids_json" | "groups_json">,
): AgentRights {
  return parseAgentRights({
    accountIds: parseJsonSafe<Array<string>>(row.account_ids_json, []),
    groups: parseJsonSafe<Array<string>>(row.groups_json, []),
  });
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

function splitCalendarName(row: { readonly display_name: string; readonly label: string }) {
  return { name: row.display_name, owner: row.label === row.display_name ? "" : row.label };
}

function nameGrantableAccount(row: {
  readonly source: string;
  readonly display_name: string;
  readonly label: string;
  readonly address: string;
}): string {
  if (row.source === "calendar") {
    const { name, owner } = splitCalendarName(row);
    return `calendar ${name}${owner === "" ? "" : ` (${owner})`}`;
  }
  if (row.source === "teams") return `Teams ${row.address || row.display_name}`;
  if (row.source === "slack") return `Slack ${row.display_name}`;
  if (row.source === "whatsapp") return `WhatsApp ${row.address}`;
  return row.address || row.display_name;
}

/** Lists all accounts, leaving out stand-in rows for chat apps that are still locked. */
export function queryKnownAccounts(db: DatabaseSync): Array<GrantableAccount> {
  const rows = sqlAll<{
    readonly id: string;
    readonly source: SourceKind;
    readonly display_name: string;
    readonly label: string;
    readonly address: string;
    readonly is_personal: number;
    readonly enabled: number;
    readonly read_only: number | null;
  }>(
    db,
    `SELECT id, source, display_name, label, address, is_personal, enabled,
       meta_json ->> '$.readOnly' AS read_only
     FROM accounts ORDER BY seq ASC`,
  );
  return rows
    .filter((row) => !isPlaceholderAccount(row.id))
    .map((row) => ({
      id: row.id,
      name: nameGrantableAccount(row),
      source: row.source,
      calendar: row.source === "calendar" ? splitCalendarName(row) : undefined,
      isPrivate: row.is_personal === 1,
      readOnly: row.source === "calendar" && row.read_only === 1,
      state: row.enabled === 1 ? "on" : "off",
    }));
}

/** Lists the accounts that are switched on, the only ones a connection can be given or read. */
export function queryGrantableAccounts(db: DatabaseSync): Array<GrantableAccount> {
  return queryKnownAccounts(db).filter((account) => account.state === "on");
}

/** Finds the accounts to give a connection, and refuses all of them when one is not switched on. */
export function requireGrantableAccounts(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): Array<GrantableAccount> {
  if (accountIds.length === 0) throw new KnownFailure("Choose an account first");
  const known = new Map(queryKnownAccounts(db).map((account) => [account.id, account]));
  const missingId = accountIds.find((id) => known.get(id)?.state !== "on");
  if (missingId !== undefined) {
    const name = known.get(missingId)?.name;
    const reason = name === undefined ? "One account is no longer set up" : `${name} is off`;
    throw new KnownFailure(`${reason}, so nothing was changed`);
  }
  const wanted = new Set(accountIds);
  return [...known.values()].filter((account) => wanted.has(account.id));
}

function summarizeAgentStatus(agent: {
  readonly isRevoked: boolean;
  readonly isPaused: boolean;
  readonly readableCount: number;
}): string {
  if (agent.isRevoked) {
    return "Access revoked";
  }
  if (agent.isPaused) {
    return "Paused";
  }
  if (agent.readableCount === 0) {
    return "No accounts";
  }
  return `${String(agent.readableCount)} ${agent.readableCount === 1 ? "account" : "accounts"}`;
}

function parseLastActive(stored: string | null): number | undefined {
  const timestampMs = Number(stored);
  return timestampMs > 0 ? timestampMs : undefined;
}

/** True as soon as one connection is stored, revoked ones included. */
export function hasAgentConnections(db: DatabaseSync): boolean {
  return sqlGet(db, `SELECT 1 FROM connections LIMIT 1`) !== undefined;
}

/** Reads MAC-signed agent connections and their recent audit trail. */
export function queryAgents(store: StoreDb): Array<AgentConnectionView> {
  const { db } = store;
  const rows = sqlAll<
    SignedConnectionRow & {
      readonly name: string;
      readonly client: string;
      readonly last_active: string | null;
      readonly created_at: number;
      readonly icon_json: string | null;
      readonly suggested_icon_json: string | null;
    }
  >(
    db,
    `SELECT id, name, client, token_hash, account_ids_json, groups_json, send_policy, last_active,
            revoked, auth_generation, mac, created_at, icon_json, suggested_icon_json
     FROM connections ORDER BY created_at DESC`,
  );

  const isPaused = store.macKeyProblem !== undefined;
  const available = new Set(queryGrantableAccounts(db).map((acc) => acc.id));
  return rows.map((r) => {
    const isTrusted = hasValidSignature(store, r);
    const isAltered = !isTrusted && !isPaused;
    const rights = isTrusted ? readSignedRights(r) : NO_RIGHTS;
    const readableCount = rights.read.filter((id) => available.has(id)).length;
    return {
      id: r.id,
      name: r.name,
      client: r.client,
      icon: parseStoredIcon(r.icon_json),
      suggestedIcon: readSuggestedIcon(store, r),
      summary:
        isAltered && r.revoked === 0
          ? "Changed outside Airdust"
          : summarizeAgentStatus({ isRevoked: r.revoked === 1, isPaused, readableCount }),
      lastActive: parseLastActive(r.last_active),
      revoked: r.revoked === 1,
      isAltered,
      authGeneration: r.auth_generation,
      connectedAt: r.created_at,
      rights,
      activity: queryAgentActivity(db, r.id),
    };
  });
}

/**
 * Keeps the rights that count in these accounts. In a calendar that became read only that is only
 * reading, whatever was given before.
 */
export function limitRights(given: AgentRights, accounts: ReadonlyArray<GrantableAccount>) {
  const writableIds = accounts.filter(({ readOnly }) => !readOnly).map(({ id }) => id);
  const rights = withoutLooseRights({
    ...given,
    read: accounts.map(({ id }) => id),
    draft: writableIds.filter((id) => given.draft.includes(id)),
  });
  const levelIn = (accountId: string): AgentLevel => levelInAccount(rights, accountId);
  return { rights, level: levelOf(rights), levelIn };
}
