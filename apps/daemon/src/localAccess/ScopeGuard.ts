// @effect-diagnostics globalDate:off
import type { AgentUse } from "../store/AgentActivity.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";
import {
  describeDraft,
  describeList,
  describeRead,
  describeReply,
  describeSearch,
} from "./describeUse.ts";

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

type OperationOutcome =
  | { readonly ok: true; readonly data: unknown; readonly use: AgentUse }
  | LocalAccessFailure;

type Operation = (
  scoped: ScopedDb,
  params: Record<string, unknown>,
) => OperationOutcome | Promise<OperationOutcome>;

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
  search: async (scoped, params) => {
    const query = readText(params, "query");
    if (query.length === 0) return invalid("Give some words to search for");
    return {
      ok: true,
      data: await scoped.search(query, readLimit(params)),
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
  notFound: { ok: false, code: "notFound", message: "Nothing with that id can be answered" },
  unknownMessage: {
    ok: false,
    code: "notFound",
    message:
      "This id does not say which message you mean. For mail, search again and use its new id. In a channel, use the id of a message that somebody else wrote",
  },
  notAllowedHere: {
    ok: false,
    code: "forbidden",
    message: "This connection may only read this account, not write drafts in it",
  },
  alreadyWaiting: invalid(
    "Your draft for this conversation is still waiting for the person to look at it",
  ),
  alreadyAnswered: invalid(
    "This message has an answer already or is not the last one of its conversation, so an answer is only possible as a draft",
  ),
  noRecipient: invalid("This mail has no address to answer"),
  incomplete: invalid(
    "Apple Mail has not loaded all of this mail, so who to answer is not certain. Leave a draft with drafts.reply",
  ),
  tooLong: invalid("This is too long for one message in Slack"),
  unknownRecipient: invalid(
    "This mail asks for answers at an address the person has had no mail with, so only they can answer it",
  ),
} as const;

/** What `whoami` says a connection may do. */
const ACCESS_NOTES = {
  read: "read only",
  draft: "read, and write drafts the person approves",
  write: "read, write drafts, and send replies without asking",
} as const;

const SEND_PROBLEMS = {
  ...DRAFT_PROBLEMS,
  notAllowedHere: {
    ok: false,
    code: "forbidden",
    message: "This connection may not send from this account. Leave a draft with drafts.reply",
  },
  unknownRecipient: {
    ok: false,
    code: "forbidden",
    message:
      "You may only send to people the person has written to before, so nothing was sent. Leave a draft with drafts.reply",
  },
  sendingOff: {
    ok: false,
    code: "forbidden",
    message:
      "Sending is turned off in Airdust, so nothing was sent. Leave a draft with drafts.reply, or ask the person to turn sending on in Settings",
  },
} as const;

function readReplyText(params: Record<string, unknown>): string | LocalAccessFailure {
  const text = readExactText(params, "text").replace(/\r\n?/g, "\n");
  if (text.trim().length === 0) return invalid("Give the text of the reply");
  if (text.length > MAX_DRAFT_LENGTH) {
    return invalid("This reply is too long. Keep it under 50,000 characters");
  }
  return text;
}

const SEND_OPERATIONS: Readonly<Record<string, Operation>> = {
  "replies.send": (scoped, params) => {
    const text = readReplyText(params);
    if (typeof text !== "string") return text;
    const outcome = scoped.sendReply(readText(params, "id"), text);
    if (!outcome.ok) return SEND_PROBLEMS[outcome.problem];
    const { id, accountId, to, subject } = outcome;
    const state = "goes out in one minute, unless the person stops it";
    return { ok: true, data: { id, accountId, to, subject, state }, use: describeReply(outcome) };
  },
};

const DRAFT_OPERATIONS: Readonly<Record<string, Operation>> = {
  "drafts.reply": (scoped, params) => {
    const text = readReplyText(params);
    if (typeof text !== "string") return text;
    const outcome = scoped.draftReply(readText(params, "id"), text);
    if (!outcome.ok) return DRAFT_PROBLEMS[outcome.problem];
    const { id, accountId, to, subject } = outcome;
    const data = { id, accountId, to, subject, state: "waiting for the person to approve it" };
    return { ok: true, data, use: describeDraft(outcome) };
  },
};

function findOperation(name: string): Operation | undefined {
  if (Object.hasOwn(READ_OPERATIONS, name)) return READ_OPERATIONS[name];
  if (Object.hasOwn(DRAFT_OPERATIONS, name)) return DRAFT_OPERATIONS[name];
  return Object.hasOwn(SEND_OPERATIONS, name) ? SEND_OPERATIONS[name] : undefined;
}

/** Executes a fail-closed `/local/call` operation strictly through `ScopedDb`. */
export async function executeScopedLocalCall(options: {
  readonly token: string;
  readonly operation: string;
  readonly params: Record<string, unknown>;
  readonly resolveScope: ScopeResolver;
}): Promise<LocalAccessResult> {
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
    const { connectionId, level } = scoped;
    const accounts = scoped.accounts.map(({ id, name }) => ({
      id,
      name,
      level: scoped.levelIn(id),
    }));
    return { ok: true, data: { connectionId, level, access: ACCESS_NOTES[level], accounts } };
  }
  const operation = findOperation(options.operation);
  if (operation === undefined) {
    return { ok: false, code: "notFound", message: `Unknown operation: ${options.operation}` };
  }
  if (scoped.accounts.length === 0) {
    return {
      ok: false,
      code: "forbidden",
      message: "No accounts are switched on for this connection. Turn some on in Airdust, Agents.",
    };
  }
  if (Object.hasOwn(DRAFT_OPERATIONS, options.operation) && scoped.level === "read") {
    return {
      ok: false,
      code: "forbidden",
      message:
        "This connection may only read. The person can let it write drafts in Airdust, Agents.",
    };
  }
  if (Object.hasOwn(SEND_OPERATIONS, options.operation) && scoped.level !== "write") {
    return {
      ok: false,
      code: "forbidden",
      message:
        "This connection may not send by itself. The person can allow that in Airdust, Agents.",
    };
  }
  const outcome = await operation(scoped, options.params);
  if (!outcome.ok) {
    return outcome;
  }
  scoped.recordUse(outcome.use);
  return { ok: true, data: outcome.data };
}
