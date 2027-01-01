import {
  AGENT_GLYPHS,
  AGENT_ICON_COLORS,
  type AgentIcon,
  type AgentLevel,
} from "@airdust/contracts";
import { readAgentIcon } from "@airdust/shared/agents/agentIcon";
import { AGENT_LEVELS } from "@airdust/shared/agents/agentRights";

import { hashBearerToken, type StoreDb } from "../../store/StoreDb.ts";
import {
  type AccessRequest,
  type AccessRequests,
  type AccessWish,
  type AskedAccess,
  type AskerId,
  hasAlready,
} from "./AccessRequests.ts";
import {
  ArgumentError,
  type CallArguments,
  readChoice,
  readText,
  refuseUnknownArguments,
} from "./localAccess/callArguments.ts";
import type { LocalAccessResult } from "./localAccess/ScopeGuard.ts";
import type { ScopedDb } from "./scoped/ScopedDb.ts";
import { isIconTaken, suggestAgentIcon } from "./store/AgentIcons.ts";
import { mintAgentToken } from "./store/AgentSourceMutations.ts";

const MAX_NAME_LENGTH = 40;
const MAX_REASON_LENGTH = 300;
const MAX_ACCOUNTS = 10;
const MAX_CONNECTIONS = 10;
const MAX_ACCOUNT_LENGTH = 100;

const WAITING = {
  state: "waiting",
  note: "Ask the person to look at the top of Chats in Airdust. Nothing changes until they approve it there",
};

const REQUEST_NOTES = {
  waiting: WAITING.note,
  approved: "The person agreed. look accounts shows what you may do",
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

const ACCESS_OPERATIONS = new Set(["access.request", "access.status", "access.suggestIcon"]);

/** Whether a call is about the access itself, so that it needs none and is told nothing else. */
export function isAccessCall(operation: string): boolean {
  return ACCESS_OPERATIONS.has(operation);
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

/** Reads the icon an assistant would like, one from the set or a drawing of its own. */
function readIcon(params: CallArguments): AgentIcon {
  const color = readChoice(params, "iconColor", AGENT_ICON_COLORS) ?? "blue";
  const icon = readAgentIcon(readText(params, "icon"), color);
  if (icon !== undefined) return icon;
  throw new ArgumentError(
    `icon has to be one of ${AGENT_GLYPHS.join(", ")}, or the path of a line on a grid of 24 by 24, such as M4 12h16, in 1200 characters at most`,
  );
}

/** Reads the icon a connection would like, which no other may have. */
function readFreeIcon(store: StoreDb, { connectionId }: ScopedDb, params: CallArguments) {
  const icon = readIcon(params);
  if (isIconTaken(store, icon, connectionId)) {
    throw new ArgumentError(
      `Another agent has this icon. Take another shape, or as iconColor one of ${AGENT_ICON_COLORS.join(", ")}`,
    );
  }
  return icon;
}

function readWish(params: CallArguments, level: AgentLevel): AccessWish {
  const reason = readOwnWords(params, "reason", { maxLength: MAX_REASON_LENGTH, isNeeded: true });
  return { reason, level, accounts: readAccounts(params) };
}

function ask(requests: AccessRequests, ...asked: Parameters<AccessRequests["add"]>): void {
  const refusal = requests.add(...asked);
  if (refusal !== undefined) throw new ArgumentError(refusal);
}

function askForMore(host: AccessHost, scoped: ScopedDb, params: CallArguments): unknown {
  refuseUnknownArguments(params, ["level", "accounts", "reason", "icon", "iconColor"]);
  const wish = readWish(params, readChoice(params, "level", AGENT_LEVELS) ?? "read");
  if (hasAlready(host.store, scoped.connectionId, wish)) {
    throw new ArgumentError(
      "You have all of this that Airdust can give. Ask for a higher level, or other accounts",
    );
  }
  const wantsIcon = readText(params, "icon") !== "";
  const icon = wantsIcon ? readFreeIcon(host.store, scoped, params) : undefined;
  ask(host.accessRequests, { ...wish, asker: { agentId: scoped.connectionId } });
  if (icon !== undefined) suggestAgentIcon(host.store, scoped.connectionId, icon);
  return WAITING;
}

const CONNECTION_ARGUMENTS = ["name", "level", "accounts", "icon", "iconColor"];

/** What a new connection asks for, with the token that it gets when the owner agrees. */
function readNewcomer(
  params: CallArguments,
  reason: unknown,
): { readonly token: string; readonly asked: AskedAccess } {
  const name = readOwnWords(params, "name", { maxLength: MAX_NAME_LENGTH, isNeeded: true });
  const level = readChoice(params, "level", AGENT_LEVELS) ?? "read";
  const wish = readWish({ ...params, reason }, level);
  const wantsIcon = readText(params, "icon") !== "" || readText(params, "iconColor") !== "";
  const icon = wantsIcon ? readIcon(params) : undefined;
  const token = mintAgentToken();
  return { token, asked: { ...wish, asker: { tokenHash: hashBearerToken(token), name, icon } } };
}

/** The token opens nothing until the owner approves, and is not told to anyone else or again. */
function askToConnect(requests: AccessRequests, params: CallArguments): unknown {
  refuseUnknownArguments(params, [...CONNECTION_ARGUMENTS, "reason"]);
  const { token, asked } = readNewcomer(params, params["reason"]);
  ask(requests, asked);
  return { ...WAITING, token };
}

function isRecord(value: unknown): value is CallArguments {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Asks for several connections in one go, such as one for each project. */
function askToConnectSeveral(requests: AccessRequests, params: CallArguments): unknown {
  refuseUnknownArguments(params, ["connections", "reason"]);
  const wanted: unknown = params["connections"];
  if (!Array.isArray(wanted) || !wanted.every(isRecord) || wanted.length > MAX_CONNECTIONS) {
    throw new ArgumentError(`connections has to be a list of ${String(MAX_CONNECTIONS)} at most`);
  }
  const newcomers = wanted.map((one) => {
    refuseUnknownArguments(one, CONNECTION_ARGUMENTS);
    return readNewcomer(one, params["reason"]);
  });
  const [first, ...others] = newcomers.map(({ asked }) => asked);
  if (first === undefined) throw new ArgumentError("Give at least one connection");
  ask(requests, first, ...others);
  return { ...WAITING, tokens: newcomers.map(({ token }) => token) };
}

function describeRequest(requests: AccessRequests, asker: AskerId) {
  const state = requests.findLast(asker)?.state;
  return state === undefined ? undefined : { state, note: REQUEST_NOTES[state] };
}

const REDUCED_NOTE =
  "You got less than you asked for. look accounts shows what you may do. Work with that, and do not ask for the rest again unless the person tells you to";

/** Says what the person answered to a request, or that they did not yet. */
export function describeAnswer({ state, isReduced }: AccessRequest): string {
  return isReduced ? REDUCED_NOTE : REQUEST_NOTES[state];
}

/** Tells a connection what it asked for last, and whether it got all of that. */
function describeOutcome(request: AccessRequest | undefined) {
  if (request === undefined) return undefined;
  const { state, level, accounts, isReduced } = request;
  return { state, asked: { level, accounts }, isReduced, note: describeAnswer(request) };
}

const AGENTS_PAUSED: LocalAccessResult = {
  ok: false,
  code: "forbidden",
  message: "All agents are paused. Tell the person to open Airdust, Settings, Agents, to see why",
};

const UNKNOWN_TOKEN_NOTE =
  "Airdust does not know this token, or its access was revoked. Run connect with the same airdust program to ask again";

/** Says why a token opens nothing: all are paused, or asking to connect has no yes yet. */
export function explainRefusedToken(
  { store, accessRequests: requests }: AccessHost,
  token: string,
): LocalAccessResult | undefined {
  if (store.macKeyProblem !== undefined) return AGENTS_PAUSED;
  const own = describeRequest(requests, { tokenHash: hashBearerToken(token) });
  if (own === undefined || own.state === "approved") return undefined;
  return { ok: false, code: "unauthorized", message: `Not connected yet. ${own.note}` };
}

function answerRequest(host: AccessHost, call: AccessCall): LocalAccessResult {
  const { accessRequests: requests } = host;
  const { token, params, scoped } = call;
  if (scoped !== undefined) return { ok: true, data: askForMore(host, scoped, params) };
  if (token === "") {
    const askNow = params["connections"] === undefined ? askToConnect : askToConnectSeveral;
    return { ok: true, data: askNow(requests, params) };
  }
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

/** Keeps the icon a connection would like. It changes nothing until the owner uses it. */
function suggestIcon({ store }: AccessHost, { params, scoped }: AccessCall): LocalAccessResult {
  refuseUnknownArguments(params, ["icon", "iconColor"]);
  if (scoped === undefined) {
    return { ok: false, code: "unauthorized", message: "Only a connected agent can do this" };
  }
  suggestAgentIcon(store, scoped.connectionId, readFreeIcon(store, scoped, params));
  return {
    ok: true,
    data: { note: "The person sees it in Airdust, in Settings under Agents, and can use it" },
  };
}

/**
 * Lets an assistant ask the owner for access and see what became of it. Asking gives nothing, and
 * no answer tells which accounts there are.
 */
export function answerAccessCall(host: AccessHost, call: AccessCall): LocalAccessResult {
  if (host.store.macKeyProblem !== undefined) return AGENTS_PAUSED;
  try {
    if (call.operation === "access.request") return answerRequest(host, call);
    if (call.operation === "access.suggestIcon") return suggestIcon(host, call);
    return answerStatus(host.accessRequests, call);
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error;
    return { ok: false, code: "invalid", message: error.message };
  }
}
