// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import type { SafetySwitches } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { sqlAll } from "../store/queryRows.ts";
import { SAMPLE_MODE_REFUSAL } from "../store/SafetyPolicy.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { AccessRequests } from "./AccessRequests.ts";
import {
  type ConfirmationRequirement,
  evaluateAgentChange,
  evaluateApproveRequests,
  evaluateConnect,
  evaluateSetRevoked,
} from "./agentConfirmation.ts";
import { timingSafeTokenMatch } from "./httpHelpers.ts";

const CONFIRM_TTL_MS = 5 * 60_000;
const MAX_PENDING_CONFIRMATIONS = 32;

/** The parts of the daemon that a question to the owner is about. */
interface ConfirmationHost {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
  readonly accessRequests: AccessRequests;
}

interface PendingConfirmation {
  readonly method: string;
  readonly paramsHash: string;
  readonly reason: string;
  readonly fingerprint: string;
  readonly expiresAt: number;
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

const SAFETY_PROMPTS: Readonly<Record<keyof SafetySwitches, string>> = {
  allowSend: "enable outbound sending for Mail and Chat",
  allowCalendarChanges: "turn on changes to Apple Calendar",
  allowMailChanges: "turn on changes to Apple Mail",
  allowChatReadMarks: "turn on marking chats read in Teams, Slack and WhatsApp",
  allowReminderChanges: "turn on changes to Apple Reminders",
};

function evaluateStartOverConfirmation(store: StoreDb): ConfirmationRequirement {
  if (store.macKeyProblem === undefined || store.macKeyProblem === "unreadable") {
    throw new KnownFailure("Starting over is only possible when the key is gone");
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
  if (mode === "local-fixtures") throw new KnownFailure(SAMPLE_MODE_REFUSAL);
  if (others.length > 0) throw new Error("Only one switch can be turned on at a time");
  const [name, reason] = first;
  return { required: true, reason, fingerprint: name };
}

/**
 * Evaluates whether a UI RPC invocation widens privileges and therefore requires daemon-enforced
 * confirmation on the desktop, returning the daemon-authoritative prompt reason when required.
 */
export function evaluateConfirmationRequirement(
  { store, mode, accessRequests }: ConfirmationHost,
  method: string,
  params: Record<string, unknown>,
): ConfirmationRequirement {
  switch (method) {
    case "agents.approveRequests":
      return evaluateApproveRequests(store, accessRequests, params);
    case "agents.connect":
      return evaluateConnect(store, params);
    case "agents.change":
      return evaluateAgentChange(store, params);
    case "agents.setRevoked":
      return evaluateSetRevoked(store, params);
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
    readonly host: ConfirmationHost;
    readonly method: string;
    readonly params: Record<string, unknown>;
    readonly nowMs?: number | undefined;
  }): { readonly confirmId: string; readonly reason: string; readonly expiresAt: number } {
    const req = evaluateConfirmationRequirement(args.host, args.method, args.params);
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
    readonly host: ConfirmationHost;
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
    const recheck = evaluateConfirmationRequirement(args.host, args.method, args.params);
    return (
      recheck.required &&
      recheck.reason === entry.reason &&
      recheck.fingerprint === entry.fingerprint
    );
  }
}
