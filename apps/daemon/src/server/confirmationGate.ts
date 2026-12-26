// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import type { SafetySwitches } from "@airdust/contracts";

import {
  canWriteDrafts,
  type GrantableAccount,
  queryGrantableAccounts,
  queryKnownAccounts,
  requireGrantableAccounts,
} from "../store/AgentConnectionQueries.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import { SAMPLE_MODE_REFUSAL } from "../store/SafetyPolicy.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { timingSafeTokenMatch } from "./httpHelpers.ts";
import { readStringList } from "./rpcHelpers.ts";

const CONFIRM_TTL_MS = 5 * 60_000;
const MAX_PENDING_CONFIRMATIONS = 32;

/** Outcome of evaluating whether an RPC invocation requires confirmation on the desktop. */
export type ConfirmationRequirement =
  | { readonly required: false }
  | { readonly required: true; readonly reason: string; readonly fingerprint: string };

interface PendingConfirmation {
  readonly method: string;
  readonly paramsHash: string;
  readonly reason: string;
  readonly fingerprint: string;
  readonly expiresAt: number;
}

function sanitizeLabel(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text
    .replace(/[\x00-\x1f\x7f"\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
}

function serializeCanonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : serializeCanonicalJson(item))).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, val]) => val !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${serializeCanonicalJson(v)}`).join(",")}}`;
}

function canonicalParamsHash(params: Record<string, unknown>): string {
  return NodeCrypto.createHash("sha256").update(serializeCanonicalJson(params)).digest("hex");
}

function loadConnectionSummary(store: StoreDb, agentId: string) {
  store.requireMacSecret();
  return sqlGet<{
    readonly name: string;
    readonly account_ids_json: string;
    readonly groups_json: string;
    readonly revoked: number;
  }>(
    store.db,
    `SELECT name, account_ids_json, groups_json, revoked FROM connections WHERE id = ?`,
    agentId,
  );
}

const STATE_NOTES = { on: "", off: " (off now)", gone: " (no longer set up)" };

function describeAccount(account: GrantableAccount): string {
  const name = `"${sanitizeLabel(account.name, account.id)}"${STATE_NOTES[account.state]}`;
  return account.isPrivate ? `private ${name}` : name;
}

function summarizeAccess(granted: ReadonlyArray<GrantableAccount>): string {
  if (granted.length === 0) {
    return "no account access";
  }
  const mustBeNamed = (acc: GrantableAccount) => acc.isPrivate || acc.state !== "on";
  const named = granted.filter(mustBeNamed);
  const ordered = [...named, ...granted.filter((acc) => !mustBeNamed(acc))];
  const visibleCount = Math.max(3, named.length);
  const shown = ordered.slice(0, visibleCount).map(describeAccount).join(", ");
  const hiddenCount = granted.length - visibleCount;
  return `access to ${shown}${hiddenCount > 0 ? ` (+${String(hiddenCount)} more)` : ""}`;
}

const DRAFTING_NOTE = " and let it write drafts for you";

function evaluateConnectConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  store.requireMacSecret();
  const clientLabel = sanitizeLabel(params["clientLabel"], "Local agent");
  const requested = new Set(readStringList(params, "accountIds"));
  const granted = queryGrantableAccounts(store.db).filter((acc) => requested.has(acc.id));
  const drafting = params["canDraft"] === true ? DRAFTING_NOTE : "";
  return {
    required: true,
    reason: `connect agent ${clientLabel} with ${summarizeAccess(granted)}${drafting}`,
    fingerprint: JSON.stringify(granted),
  };
}

function evaluateSetAccountsConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  if (params["enabled"] !== true) {
    return { required: false };
  }
  const agentId = typeof params["agentId"] === "string" ? params["agentId"] : "";
  const conn = loadConnectionSummary(store, agentId);
  if (conn === undefined) {
    throw new Error("This connection no longer exists");
  }
  const targets = requireGrantableAccounts(store.db, readStringList(params, "accountIds"));
  const names = targets.map(describeAccount).join(", ");
  const drafting = canWriteDrafts(conn.groups_json) ? DRAFTING_NOTE : "";
  return {
    required: true,
    reason: `give ${sanitizeLabel(conn.name, "agent")} access to ${names}${drafting}`,
    fingerprint: JSON.stringify([targets, conn.account_ids_json, conn.groups_json]),
  };
}

/**
 * Reads a connection's saved accounts, including ones that would be readable again if they came
 * back.
 */
function querySavedAccounts(store: StoreDb, accountIdsJson: string): Array<GrantableAccount> {
  const known = new Map(queryKnownAccounts(store.db).map((acc) => [acc.id, acc]));
  return parseJsonSafe<Array<string>>(accountIdsJson, []).map(
    (id) => known.get(id) ?? { id, name: id, isPrivate: false, state: "gone" },
  );
}

function evaluateSetDraftingConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  if (params["canDraft"] !== true) {
    return { required: false };
  }
  const agentId = typeof params["agentId"] === "string" ? params["agentId"] : "";
  const conn = loadConnectionSummary(store, agentId);
  if (conn === undefined) {
    throw new Error("This connection no longer exists");
  }
  const granted = querySavedAccounts(store, conn.account_ids_json);
  return {
    required: true,
    reason: `let ${sanitizeLabel(conn.name, "agent")} write drafts for you, with ${summarizeAccess(granted)}`,
    fingerprint: JSON.stringify([conn.revoked, conn.groups_json, granted]),
  };
}

function evaluateSetRevokedConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  if (params["revoked"] === true) {
    return { required: false };
  }
  const agentId = typeof params["agentId"] === "string" ? params["agentId"] : "";
  const conn = loadConnectionSummary(store, agentId);
  if (conn === undefined || conn.revoked === 0) {
    return { required: false };
  }
  const granted = querySavedAccounts(store, conn.account_ids_json);
  const drafting = canWriteDrafts(conn.groups_json) ? DRAFTING_NOTE : "";
  return {
    required: true,
    reason: `restore ${sanitizeLabel(conn.name, "agent")} with ${summarizeAccess(granted)}${drafting}`,
    fingerprint: JSON.stringify([agentId, conn.revoked, conn.groups_json, granted]),
  };
}

const SAFETY_PROMPTS: Readonly<Record<keyof SafetySwitches, string>> = {
  allowSend: "enable outbound sending for Mail and Chat",
  allowCalendarChanges: "turn on changes to Apple Calendar",
  allowMailChanges: "turn on changes to Apple Mail",
  allowChatReadMarks: "turn on marking chats read in Teams and Slack",
  allowReminderChanges: "turn on changes to Apple Reminders",
};

function evaluateStartOverConfirmation(store: StoreDb): ConfirmationRequirement {
  if (store.macKeyProblem === undefined || store.macKeyProblem === "unreadable") {
    throw new Error("Starting over is only possible when the key is gone");
  }
  const connections = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM connections ORDER BY id`,
  );
  return {
    required: true,
    reason: "disconnect every agent and make a new key",
    fingerprint: JSON.stringify([store.macKeyProblem, connections]),
  };
}

function evaluateSafetyModeConfirmation(
  mode: "live" | "local-fixtures",
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const wanted = Object.entries(SAFETY_PROMPTS).filter(([name]) => params[name] === true);
  const [first, ...others] = wanted;
  if (first === undefined) return { required: false };
  if (mode === "local-fixtures") throw new Error(SAMPLE_MODE_REFUSAL);
  if (others.length > 0) throw new Error("Only one switch can be turned on at a time");
  const [name, reason] = first;
  return { required: true, reason, fingerprint: name };
}

/**
 * Evaluates whether a UI RPC invocation widens privileges and therefore requires daemon-enforced
 * confirmation on the desktop, returning the daemon-authoritative prompt reason when required.
 */
export function evaluateConfirmationRequirement(
  store: StoreDb,
  mode: "live" | "local-fixtures",
  method: string,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  switch (method) {
    case "agents.connect":
      return evaluateConnectConfirmation(store, params);
    case "agents.setAccounts":
      return evaluateSetAccountsConfirmation(store, params);
    case "agents.setDrafting":
      return evaluateSetDraftingConfirmation(store, params);
    case "agents.setRevoked":
      return evaluateSetRevokedConfirmation(store, params);
    case "agents.startOver":
      return evaluateStartOverConfirmation(store);
    case "system.setSafetyMode":
      return evaluateSafetyModeConfirmation(mode, params);
    default:
      return { required: false };
  }
}

/** Single-use, short-lived pending confirmation registry bound to method, params, and reason. */
export class ConfirmationGate {
  private readonly pending = new Map<string, PendingConfirmation>();

  private evictExpired(nowMs: number): void {
    for (const [id, entry] of this.pending) {
      if (nowMs > entry.expiresAt) {
        this.pending.delete(id);
      }
    }
  }

  prepare(args: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly method: string;
    readonly params: Record<string, unknown>;
    readonly nowMs?: number | undefined;
  }): { readonly confirmId: string; readonly reason: string; readonly expiresAt: number } {
    const req = evaluateConfirmationRequirement(args.store, args.mode, args.method, args.params);
    if (!req.required) {
      throw new Error(`Method does not require host confirmation: ${args.method}`);
    }
    const now = args.nowMs ?? Date.now();
    this.evictExpired(now);
    while (this.pending.size >= MAX_PENDING_CONFIRMATIONS) {
      const oldest = this.pending.keys().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
    const confirmId = NodeCrypto.randomBytes(24).toString("hex");
    const expiresAt = now + CONFIRM_TTL_MS;
    this.pending.set(confirmId, {
      method: args.method,
      paramsHash: canonicalParamsHash(args.params),
      reason: req.reason,
      fingerprint: req.fingerprint,
      expiresAt,
    });
    return { confirmId, reason: req.reason, expiresAt };
  }

  consume(args: {
    readonly store: StoreDb;
    readonly mode: "live" | "local-fixtures";
    readonly confirmId: string;
    readonly method: string;
    readonly params: Record<string, unknown>;
    readonly nowMs?: number | undefined;
  }): boolean {
    const entry = this.pending.get(args.confirmId);
    this.pending.delete(args.confirmId);
    if (entry === undefined) {
      return false;
    }
    const now = args.nowMs ?? Date.now();
    if (now > entry.expiresAt || entry.method !== args.method) {
      return false;
    }
    if (!timingSafeTokenMatch(entry.paramsHash, canonicalParamsHash(args.params))) {
      return false;
    }
    const recheck = evaluateConfirmationRequirement(
      args.store,
      args.mode,
      args.method,
      args.params,
    );
    return (
      recheck.required &&
      recheck.reason === entry.reason &&
      recheck.fingerprint === entry.fingerprint
    );
  }
}
