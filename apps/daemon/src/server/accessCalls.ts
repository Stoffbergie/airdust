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
import { hashBearerToken } from "../store/StoreDb.ts";
import type { AccessAsker, AccessRequests, AccessWish, AskerId } from "./AccessRequests.ts";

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
  approved: "The person agreed, maybe to less than you asked for. whoami shows what you may do",
  declined: "The person said no. Do not ask again unless they tell you to",
  expired: "Nobody answered within a day. Ask again only if it is still needed",
};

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

/** Whether a connection may do all of this already, as far as it can tell by itself. */
function hasAlready(scoped: ScopedDb, { level, accounts }: AccessWish): boolean {
  const reaches = (had: AgentLevel) => AGENT_LEVELS.indexOf(had) >= AGENT_LEVELS.indexOf(level);
  if (accounts.length === 0) return reaches(scoped.level);
  return accounts.every((wanted) =>
    scoped.accounts.some(
      ({ id, name }) => [id, name].includes(wanted) && reaches(scoped.levelIn(id)),
    ),
  );
}

function askForMore(requests: AccessRequests, scoped: ScopedDb, params: CallArguments): unknown {
  refuseUnknownArguments(params, ["level", "accounts", "reason"]);
  const wish = readWish(params, readChoice(params, "level", AGENT_LEVELS) ?? "read");
  if (hasAlready(scoped, wish)) {
    throw new ArgumentError("You have this already. Give a higher level, or other accounts");
  }
  ask(requests, { agentId: scoped.connectionId }, wish);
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
  const state = requests.findState(asker);
  return state === undefined ? undefined : { state, note: REQUEST_NOTES[state] };
}

const UNKNOWN_TOKEN: LocalAccessResult = {
  ok: false,
  code: "unauthorized",
  message: "Airdust does not know this token, or its access was revoked. Ask to connect again",
};

/** Says what became of asking to connect when a token opens nothing yet, or nothing else is known. */
export function explainRefusedToken(
  requests: AccessRequests,
  token: string,
): LocalAccessResult | undefined {
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  if (own === undefined || own.state === "approved") return undefined;
  return { ok: false, code: "unauthorized", message: `Not connected yet. ${own.note}` };
}

function answerRequest(requests: AccessRequests, call: AccessCall): LocalAccessResult {
  const { token, params, scoped } = call;
  if (scoped !== undefined) return { ok: true, data: askForMore(requests, scoped, params) };
  if (token === "") return { ok: true, data: askToConnect(requests, params) };
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  if (own === undefined || own.state === "approved") return UNKNOWN_TOKEN;
  throw new ArgumentError(`You asked to connect already. ${own.note}`);
}

function answerStatus(requests: AccessRequests, call: AccessCall): LocalAccessResult {
  const { token, params, scoped } = call;
  refuseUnknownArguments(params, []);
  if (scoped !== undefined) {
    const request = describeRequest(requests, { agentId: scoped.connectionId });
    return { ok: true, data: { state: "connected", level: scoped.level, request } };
  }
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  return own === undefined || own.state === "approved" ? UNKNOWN_TOKEN : { ok: true, data: own };
}

/**
 * Lets an assistant ask the owner for access and see what became of it. Asking gives nothing, and
 * no answer tells which accounts there are.
 */
export function answerAccessCall(requests: AccessRequests, call: AccessCall): LocalAccessResult {
  try {
    return call.operation === "access.request"
      ? answerRequest(requests, call)
      : answerStatus(requests, call);
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    return { ok: false, code: "invalid", message: error.message };
  }
}
