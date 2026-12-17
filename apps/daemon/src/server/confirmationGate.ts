// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import type { AgentScopeView } from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { timingSafeTokenMatch } from "./httpHelpers.ts";

const CONFIRM_TTL_MS = 60_000;
const MAX_PENDING_CONFIRMATIONS = 32;

/** Outcome of evaluating whether an RPC invocation requires host Touch ID confirmation. */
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
  return sqlGet<{
    readonly name: string;
    readonly scopes_json: string;
    readonly revoked: number;
  }>(store.db, `SELECT name, scopes_json, revoked FROM connections WHERE id = ?`, agentId);
}

function evaluateConnectConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const clientLabel = sanitizeLabel(params["clientLabel"], "Local agent");
  const requested = Array.isArray(params["accountIds"])
    ? new Set(params["accountIds"].filter((v): v is string => typeof v === "string"))
    : new Set<string>();
  const eligible = sqlAll<{
    readonly id: string;
    readonly address: string;
    readonly display_name: string;
  }>(
    store.db,
    `SELECT id, address, display_name FROM accounts WHERE enabled = 1 AND is_personal = 0 ORDER BY seq ASC`,
  );
  const granted = eligible.filter((acc) => requested.has(acc.id));
  const fingerprint = JSON.stringify(granted.map((acc) => acc.id));
  if (granted.length === 0) {
    return {
      required: true,
      reason: `connect agent ${clientLabel} with no account access`,
      fingerprint,
    };
  }
  const labels = granted.map((acc) => sanitizeLabel(acc.address || acc.display_name, acc.id));
  const summary =
    labels.length <= 3
      ? labels.join(", ")
      : `${labels.slice(0, 3).join(", ")} (+${String(labels.length - 3)} more)`;
  return {
    required: true,
    reason: `connect agent ${clientLabel} with access to ${summary}`,
    fingerprint,
  };
}

function evaluateToggleScopeConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const agentId = typeof params["agentId"] === "string" ? params["agentId"] : "";
  const scopeId = typeof params["scopeId"] === "string" ? params["scopeId"] : "";
  const conn = loadConnectionSummary(store, agentId);
  if (conn === undefined) return { required: false };
  const scopes = parseJsonSafe<Array<AgentScopeView>>(conn.scopes_json, []);
  const target = scopes.find((s) => s.id === scopeId);
  if (target === undefined) return { required: false };
  if (target.privateLocked === true || target.pendingRequest === true) {
    throw new Error("Protected or pending scope cannot be toggled directly");
  }
  if (target.enabled) {
    return { required: false };
  }
  const agentName = sanitizeLabel(conn.name, "agent");
  const scopeLabel = sanitizeLabel(target.primary, "account");
  return {
    required: true,
    reason: `grant ${agentName} access to ${scopeLabel}`,
    fingerprint: JSON.stringify([target.accountId, target.enabled]),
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
  return {
    required: true,
    reason: `restore access for ${sanitizeLabel(conn.name, "agent")}`,
    fingerprint: JSON.stringify([agentId, conn.revoked]),
  };
}

function evaluateApprovePendingConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const agentId = typeof params["agentId"] === "string" ? params["agentId"] : "";
  const conn = loadConnectionSummary(store, agentId);
  const agentName = sanitizeLabel(conn?.name, "agent");
  const scopes =
    conn !== undefined ? parseJsonSafe<Array<AgentScopeView>>(conn.scopes_json, []) : [];
  const pendingScopes = scopes.filter((s) => s.pendingRequest === true);
  const fingerprint = JSON.stringify(pendingScopes.map((s) => s.accountId));
  const firstPending = pendingScopes[0];
  if (firstPending !== undefined) {
    return {
      required: true,
      reason: `approve ${agentName} access to ${sanitizeLabel(firstPending.primary, "requested source")}`,
      fingerprint,
    };
  }
  return { required: true, reason: `approve pending access for ${agentName}`, fingerprint };
}

function evaluateAccountUpdateConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  if (params["isPersonal"] !== false) {
    return { required: false };
  }
  const accountId = typeof params["accountId"] === "string" ? params["accountId"] : "";
  const acc = sqlGet<{
    readonly address: string;
    readonly display_name: string;
    readonly is_personal: number;
  }>(store.db, `SELECT address, display_name, is_personal FROM accounts WHERE id = ?`, accountId);
  if (acc === undefined || acc.is_personal === 0) {
    return { required: false };
  }
  const label = sanitizeLabel(acc.address || acc.display_name, accountId);
  return {
    required: true,
    reason: `mark personal account ${label} as eligible for agent access`,
    fingerprint: JSON.stringify([accountId, acc.is_personal]),
  };
}

function evaluateSafetyModeConfirmation(
  mode: "live" | "local-fixtures",
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const wantsSend = params["allowSend"] === true;
  const wantsWriteback = params["allowWriteback"] === true;
  if (!wantsSend && !wantsWriteback) {
    return { required: false };
  }
  if (mode === "local-fixtures") {
    throw new Error("Outbound sending and native writeback cannot be enabled in fixture mode");
  }
  const fingerprint = JSON.stringify([wantsSend, wantsWriteback]);
  if (wantsSend && wantsWriteback) {
    return {
      required: true,
      reason: "enable outbound sending and native Mail/Calendar writeback",
      fingerprint,
    };
  }
  if (wantsSend) {
    return { required: true, reason: "enable outbound sending for Mail and Chat", fingerprint };
  }
  return {
    required: true,
    reason: "enable native Mail and Calendar writeback",
    fingerprint,
  };
}

/**
 * Evaluates whether a UI RPC invocation widens privileges and therefore requires daemon-enforced
 * host Touch ID confirmation, returning the daemon-authoritative prompt reason when required.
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
    case "agents.approvePending":
      return evaluateApprovePendingConfirmation(store, params);
    case "agents.toggleScope":
      return evaluateToggleScopeConfirmation(store, params);
    case "agents.setRevoked":
      return evaluateSetRevokedConfirmation(store, params);
    case "accounts.update":
      return evaluateAccountUpdateConfirmation(store, params);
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
