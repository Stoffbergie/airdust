// @effect-diagnostics globalDate:off
import type { AgentUse } from "../store/AgentActivity.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";
import { describeDraft, describeList, describeRead, describeSearch } from "./describeUse.ts";

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

interface LocalAccessFailure {
  readonly ok: false;
  readonly code: "unauthorized" | "forbidden" | "notFound" | "invalid";
  readonly message: string;
}

/** Result returned by `ScopeGuard` when authorizing a local CLI/MCP request. */
export type LocalAccessResult = { readonly ok: true; readonly data: unknown } | LocalAccessFailure;

/** Resolver callback provided by daemon wiring so `localAccess` never imports `StoreDb`. */
export type ScopeResolver = (token: string) => ScopedDb | undefined;

type Operation = (
  scoped: ScopedDb,
  params: Record<string, unknown>,
) => { readonly ok: true; readonly data: unknown; readonly use: AgentUse } | LocalAccessFailure;

function invalid(message: string): LocalAccessFailure {
  return { ok: false, code: "invalid", message };
}

function readExactText(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value : "";
}

function readText(params: Record<string, unknown>, key: string): string {
  return readExactText(params, key).trim();
}

function readLimit(params: Record<string, unknown>): number {
  const value = params["limit"];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_LIST_LIMIT;
  }
  return Math.min(MAX_LIST_LIMIT, Math.max(1, Math.trunc(value)));
}

function isCalendarDay(day: string): boolean {
  const timestampMs = Date.parse(day);
  return !Number.isNaN(timestampMs) && new Date(timestampMs).toISOString().startsWith(day);
}

/** Reads an optional date in local time: undefined when left out, NaN when it is not a real date. */
function readDate(params: Record<string, unknown>, key: string): number | undefined {
  const text = String(params[key] ?? "").trim();
  if (text.length === 0) {
    return undefined;
  }
  const [, day, time = "T00:00"] = /^(\d{4}-\d{2}-\d{2})(T.+)?$/.exec(text) ?? [];
  return day !== undefined && isCalendarDay(day) ? Date.parse(day + time) : Number.NaN;
}

function addDays(timestampMs: number, days: number): number {
  const date = new Date(timestampMs);
  return date.setDate(date.getDate() + days);
}

const READ_OPERATIONS: Readonly<Record<string, Operation>> = {
  "inbox.list": (scoped, params) => {
    const items = scoped.listInbox(readLimit(params));
    return { ok: true, data: { items }, use: describeList("inbox", items.length) };
  },
  search: (scoped, params) => {
    const query = readText(params, "query");
    if (query.length === 0) return invalid("Give some words to search for");
    return {
      ok: true,
      data: scoped.search(query, readLimit(params)),
      use: describeSearch(query),
    };
  },
  read: (scoped, params) => {
    const item = scoped.read(readText(params, "id"));
    if (item === undefined) {
      return { ok: false, code: "notFound", message: "Nothing with that id is available" };
    }
    return { ok: true, data: item, use: describeRead(item) };
  },
  "chats.list": (scoped) => {
    const chats = scoped.listChats();
    return { ok: true, data: { chats }, use: describeList("chats", chats.length) };
  },
  "calendar.list": (scoped, params) => {
    const fromMs = readDate(params, "from") ?? Date.now();
    const toMs = readDate(params, "to") ?? addDays(fromMs, 7);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
      return invalid("Give from and to as dates like 2026-12-08, with to after from");
    }
    const list = scoped.listEvents({ fromMs, toMs });
    return { ok: true, data: list, use: describeList("calendar", list.events.length) };
  },
};

const MAX_DRAFT_LENGTH = 50_000;

const DRAFT_PROBLEMS = {
  notFound: { ok: false, code: "notFound", message: "No mail with that id is available" },
  unknownMessage: {
    ok: false,
    code: "notFound",
    message:
      "This id does not say which mail you mean. Search for the mail again and use its new id",
  },
  alreadyWaiting: invalid("Your draft for this mail is still waiting for the person to look at it"),
  noRecipient: invalid("This mail has no address to answer"),
  unknownRecipient: invalid(
    "This mail asks for answers at an address the person has had no mail from, so only they can answer it",
  ),
} as const;

const DRAFT_OPERATIONS: Readonly<Record<string, Operation>> = {
  "drafts.reply": (scoped, params) => {
    const text = readExactText(params, "text").replace(/\r\n?/g, "\n");
    if (text.trim().length === 0) return invalid("Give the text of the reply");
    if (text.length > MAX_DRAFT_LENGTH) {
      return invalid("This reply is too long. Keep it under 50,000 characters");
    }
    const outcome = scoped.draftReply(readText(params, "id"), text);
    if (!outcome.ok) return DRAFT_PROBLEMS[outcome.problem];
    const { id, accountId, to, subject } = outcome;
    const data = { id, accountId, to, subject, state: "waiting for the person to approve it" };
    return { ok: true, data, use: describeDraft(outcome) };
  },
};

function findOperation(name: string): Operation | undefined {
  if (Object.hasOwn(READ_OPERATIONS, name)) return READ_OPERATIONS[name];
  return Object.hasOwn(DRAFT_OPERATIONS, name) ? DRAFT_OPERATIONS[name] : undefined;
}

/** Executes a fail-closed `/local/call` operation strictly through `ScopedDb`. */
export function executeScopedLocalCall(options: {
  readonly token: string;
  readonly operation: string;
  readonly params: Record<string, unknown>;
  readonly resolveScope: ScopeResolver;
}): LocalAccessResult {
  const scoped = options.resolveScope(options.token);
  if (scoped === undefined) {
    return {
      ok: false,
      code: "unauthorized",
      message: "This token is not valid, or its access was revoked in Airdust",
    };
  }
  if (options.operation === "whoami") {
    scoped.recordUse();
    const accounts = scoped.accounts.map((account) => ({ id: account.id, name: account.name }));
    const access = scoped.canDraft ? "read, and write drafts the person approves" : "read only";
    return { ok: true, data: { connectionId: scoped.connectionId, access, accounts } };
  }
  const operation = findOperation(options.operation);
  if (operation === undefined) {
    return { ok: false, code: "notFound", message: `Unknown operation: ${options.operation}` };
  }
  if (scoped.accounts.length === 0 || !scoped.groups.includes("read")) {
    return {
      ok: false,
      code: "forbidden",
      message: "No accounts are switched on for this connection. Turn some on in Airdust, Agents.",
    };
  }
  if (Object.hasOwn(DRAFT_OPERATIONS, options.operation) && !scoped.canDraft) {
    return {
      ok: false,
      code: "forbidden",
      message:
        "This connection may only read. The person can let it write drafts in Airdust, Agents.",
    };
  }
  const outcome = operation(scoped, options.params);
  if (!outcome.ok) {
    return outcome;
  }
  scoped.recordUse(outcome.use);
  return { ok: true, data: outcome.data };
}
