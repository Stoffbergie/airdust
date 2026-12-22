// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import { type GrantableAccount, queryGrantableAccounts } from "../store/AgentConnectionQueries.ts";
import { sqlGet } from "../store/queryRows.ts";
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
    readonly account_ids_json: string;
    readonly revoked: number;
  }>(store.db, `SELECT name, account_ids_json, revoked FROM connections WHERE id = ?`, agentId);
}

function describeAccount(account: GrantableAccount): string {
  const name = sanitizeLabel(account.name, account.id);
  return account.isPrivate ? `private ${name}` : name;
}

function evaluateConnectConfirmation(
  store: StoreDb,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  const clientLabel = sanitizeLabel(params["clientLabel"], "Local agent");
  const requested = Array.isArray(params["accountIds"])
    ? new Set(params["accountIds"].filter((v): v is string => typeof v === "string"))
    : new Set<string>();
  const granted = queryGrantableAccounts(store.db).filter((acc) => requested.has(acc.id));
  const fingerprint = JSON.stringify(granted);
  if (granted.length === 0) {
    return {
      required: true,
      reason: `connect agent ${clientLabel} with no account access`,
      fingerprint,
    };
  }
  const privateFirst = [
    ...granted.filter((acc) => acc.isPrivate),
    ...granted.filter((acc) => !acc.isPrivate),
  ];
  const visibleCount = Math.max(3, granted.filter((acc) => acc.isPrivate).length);
  const shown = privateFirst.slice(0, visibleCount).map(describeAccount).join(", ");
  const hiddenCount = granted.length - visibleCount;
  const summary = hiddenCount > 0 ? `${shown} (+${String(hiddenCount)} more)` : shown;
  return {
    required: true,
    reason: `connect agent ${clientLabel} with access to ${summary}`,
    fingerprint,
  };
}

function evaluateSetAccountConfirmation(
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
  const target = queryGrantableAccounts(store.db).find((acc) => acc.id === params["accountId"]);
  if (target === undefined) {
    throw new Error("This account is not available");
  }
  return {
    required: true,
    reason: `give ${sanitizeLabel(conn.name, "agent")} access to ${describeAccount(target)}`,
    fingerprint: JSON.stringify([target, conn.account_ids_json]),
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
    case "agents.setAccount":
      return evaluateSetAccountConfirmation(store, params);
    case "agents.setRevoked":
      return evaluateSetRevokedConfirmation(store, params);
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
