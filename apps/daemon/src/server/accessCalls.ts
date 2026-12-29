import type { AgentLevel } from "@airdust/contracts";
import { AGENT_LEVELS } from "@airdust/shared/agentRights";

import {
  ArgumentError,
  type CallArguments,
  readChoice,
  readText,
  refuseUnknownArguments,
} from "../localAccess/callArguments.ts";
import type { LocalAccessResult } from "../localAccess/ScopeGuard.ts";
import { mintAgentToken } from "../store/AgentSourceMutations.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";
import { hashBearerToken, type StoreDb } from "../store/StoreDb.ts";
import {
  type AccessAsker,
  type AccessRequest,
  type AccessRequests,
  type AccessWish,
  type AskerId,
  hasAlready,
} from "./AccessRequests.ts";

const MAX_NAME_LENGTH = 40;
const MAX_REASON_LENGTH = 300;
const MAX_ACCOUNTS = 10;
const MAX_ACCOUNT_LENGTH = 100;

const WAITING = {
  state: "waiting",
  note: "Ask the person to look in Airdust, under Agents. Nothing changes until they approve it there",
};

const REQUEST_NOTES = {
  waiting: WAITING.note,
  approved: "The person agreed. whoami shows what you may do",
  declined: "The person said no. Do not ask again unless they tell you to",
  expired: "Nobody answered within a day. Ask again only if it is still needed",
};

/** What answering such a call needs of the daemon. */
interface AccessHost {
  readonly store: StoreDb;
  readonly accessRequests: AccessRequests;
}

/** One call of an assistant that is about its own access. */
interface AccessCall {
  readonly token: string;
  readonly operation: string;
  readonly params: CallArguments;
  /** What the token opens now, or nothing when it is not that of a connection. */
  readonly scoped: ScopedDb | undefined;
}

/** Whether a call is about the access itself, so that it needs none and is told nothing else. */
export function isAccessCall(operation: string): boolean {
  return operation === "access.request" || operation === "access.status";
}

/** Reads words of an assistant as one line, without anything that could pass for something else. */
function readOwnWords(
  params: CallArguments,
  key: string,
  limits: { readonly maxLength: number; readonly isNeeded: boolean },
): string {
  const text = readText(params, key)
    .toWellFormed()
    .replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim();
  if (text === "" && limits.isNeeded) throw new ArgumentError(`Give a ${key}`);
  if (text.length <= limits.maxLength) return text;
  throw new ArgumentError(`${key} can have ${String(limits.maxLength)} characters at most`);
}

function readAccounts(params: CallArguments): ReadonlyArray<string> {
  const accounts = params["accounts"] ?? [];
  if (!Array.isArray(accounts) || accounts.length > MAX_ACCOUNTS) {
    throw new ArgumentError(`accounts has to be a list of ${String(MAX_ACCOUNTS)} at most`);
  }
  return accounts.map((account: unknown) =>
    readOwnWords({ account }, "account", { maxLength: MAX_ACCOUNT_LENGTH, isNeeded: true }),
  );
}

function readWish(params: CallArguments, level: AgentLevel): AccessWish {
  const reason = readOwnWords(params, "reason", { maxLength: MAX_REASON_LENGTH, isNeeded: true });
  return { reason, level, accounts: readAccounts(params) };
}

function ask(requests: AccessRequests, asker: AccessAsker, wish: AccessWish): void {
  const refusal = requests.add(asker, wish);
  if (refusal !== undefined) throw new ArgumentError(refusal);
}

function askForMore(host: AccessHost, scoped: ScopedDb, params: CallArguments): unknown {
  refuseUnknownArguments(params, ["level", "accounts", "reason"]);
  const wish = readWish(params, readChoice(params, "level", AGENT_LEVELS) ?? "read");
  if (hasAlready(host.store, scoped.connectionId, wish)) {
    throw new ArgumentError(
      "You have all of this that Airdust can give. Ask for a higher level, or other accounts",
    );
  }
  ask(host.accessRequests, { agentId: scoped.connectionId }, wish);
  return WAITING;
}

/** The token opens nothing until the owner approves, and is not told to anyone else or again. */
function askToConnect(requests: AccessRequests, params: CallArguments): unknown {
  refuseUnknownArguments(params, ["name", "level", "accounts", "reason"]);
  const name = readOwnWords(params, "name", { maxLength: MAX_NAME_LENGTH, isNeeded: true });
  const wish = readWish(params, readChoice(params, "level", AGENT_LEVELS) ?? "read");
  const token = mintAgentToken();
  ask(requests, { tokenHash: hashBearerToken(token), name }, wish);
  return { ...WAITING, token };
}

function describeRequest(requests: AccessRequests, asker: AskerId) {
  const state = requests.findLast(asker)?.state;
  return state === undefined ? undefined : { state, note: REQUEST_NOTES[state] };
}

const REDUCED_NOTE =
  "You got less than you asked for. whoami shows what you may do. Work with that, and do not ask for the rest again unless the person tells you to";

/** Tells a connection what it asked for last, and whether it got all of that. */
function describeOutcome(request: AccessRequest | undefined) {
  if (request === undefined) return undefined;
  const { state, level, accounts, isReduced } = request;
  const note = isReduced ? REDUCED_NOTE : REQUEST_NOTES[state];
  return { state, asked: { level, accounts }, isReduced, note };
}

const AGENTS_PAUSED: LocalAccessResult = {
  ok: false,
  code: "forbidden",
  message: "All agents are paused. Tell the person to open Airdust, Agents, to see why",
};

const UNKNOWN_TOKEN_NOTE =
  "Airdust does not know this token, or its access was revoked. Run connect with the same airdust program to ask again";

/** Says what became of asking to connect when a token opens nothing yet, or nothing else is known. */
export function explainRefusedToken(
  requests: AccessRequests,
  token: string,
): LocalAccessResult | undefined {
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  if (own === undefined || own.state === "approved") return undefined;
  return { ok: false, code: "unauthorized", message: `Not connected yet. ${own.note}` };
}

function answerRequest(host: AccessHost, call: AccessCall): LocalAccessResult {
  const { accessRequests: requests } = host;
  const { token, params, scoped } = call;
  if (scoped !== undefined) return { ok: true, data: askForMore(host, scoped, params) };
  if (token === "") return { ok: true, data: askToConnect(requests, params) };
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  if (own === undefined || own.state === "approved") {
    return { ok: false, code: "unauthorized", message: UNKNOWN_TOKEN_NOTE };
  }
  if (own.state === "waiting") throw new ArgumentError(`You asked already. ${own.note}`);
  throw new ArgumentError(`This token cannot ask again, only a new one can. ${own.note}`);
}

function answerStatus(requests: AccessRequests, call: AccessCall): LocalAccessResult {
  const { token, params, scoped } = call;
  refuseUnknownArguments(params, []);
  if (scoped !== undefined) {
    const last = requests.findLast(
      { agentId: scoped.connectionId },
      { tokenHash: hashBearerToken(token) },
    );
    const request = describeOutcome(last);
    return { ok: true, data: { state: "connected", level: scoped.level, request } };
  }
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  if (own !== undefined && own.state !== "approved") return { ok: true, data: own };
  return { ok: true, data: { state: "unknown", note: UNKNOWN_TOKEN_NOTE } };
}

/**
 * Lets an assistant ask the owner for access and see what became of it. Asking gives nothing, and
 * no answer tells which accounts there are.
 */
export function answerAccessCall(host: AccessHost, call: AccessCall): LocalAccessResult {
  if (host.store.macKeyProblem !== undefined) return AGENTS_PAUSED;
  try {
    return call.operation === "access.request"
      ? answerRequest(host, call)
      : answerStatus(host.accessRequests, call);
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    return { ok: false, code: "invalid", message: error.message };
  }
}
