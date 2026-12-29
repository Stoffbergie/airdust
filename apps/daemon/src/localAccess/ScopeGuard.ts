// @effect-diagnostics globalDate:off
import type { AgentUse } from "../store/AgentActivity.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";
import { SEARCH_KINDS, type SearchRequest } from "../store/scopedSearch.ts";
import {
  ArgumentError,
  readChoice,
  readDate,
  readMessageText,
  readId,
  readPage,
  readRequest,
  readText,
  refuseUnknownArguments,
} from "./callArguments.ts";
import {
  describeCatchUp,
  describeDraft,
  describeList,
  describeRead,
  describeReply,
  describeSearch,
} from "./describeUse.ts";
import { writeNeedsMeNow } from "./look/needsMeNow.ts";
import { draftMessage } from "./newMessage.ts";
import { describeOutOfDate, describeOutOfDateChats } from "./outOfDate.ts";
import { OVERVIEW_OPERATIONS } from "./overviewOperations.ts";
import { showOwnMessage, withdrawOwnMessage } from "./ownMessages.ts";
import { readAttachment } from "./readAttachment.ts";

interface LocalAccessFailure {
  readonly ok: false;
  readonly code: "unauthorized" | "forbidden" | "notFound" | "invalid";
  readonly message: string;
}

/** Result returned by `ScopeGuard` when authorizing a local CLI/MCP request. */
export type LocalAccessResult =
  | {
      readonly ok: true;
      readonly data: unknown;
      /** What can be missing from it. */
      readonly note?: string | undefined;
    }
  | LocalAccessFailure;

/** Resolver callback provided by daemon wiring so `localAccess` never imports `StoreDb`. */
export type ScopeResolver = (token: string) => ScopedDb | undefined;

type OperationOutcome =
  | {
      readonly ok: true;
      readonly data: unknown;
      readonly use?: AgentUse | undefined;
      readonly note?: string | undefined;
    }
  | LocalAccessFailure;

/** Answers one kind of call from what the connection may see or do. */
export type Operation = (
  scoped: ScopedDb,
  params: Record<string, unknown>,
) => OperationOutcome | Promise<OperationOutcome>;

function invalid(message: string): LocalAccessFailure {
  return { ok: false, code: "invalid", message };
}

const ALWAYS = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };

function readRange(params: Record<string, unknown>): SearchRequest["range"] {
  const after = readDate(params, "after");
  const before = readDate(params, "before");
  if (after === undefined && before === undefined) return undefined;
  const range = { fromMs: after ?? ALWAYS.fromMs, toMs: before ?? ALWAYS.toMs };
  if (range.toMs > range.fromMs) return range;
  throw new ArgumentError("before has to be a later date than after");
}

function readSearch(scoped: ScopedDb, params: Record<string, unknown>): SearchRequest {
  const query = readText(params, "query");
  const from = readText(params, "from") || undefined;
  const accountIds = scoped.accounts.map(({ id }) => id);
  const kind = readChoice(params, "kind", SEARCH_KINDS);
  const accountId = readChoice(params, "account", accountIds);
  const isAnyTime = query === "" && from === undefined && (kind ?? accountId) !== undefined;
  const range = readRange(params) ?? (isAnyTime ? ALWAYS : undefined);
  if (query === "" && from === undefined && range === undefined) {
    throw new ArgumentError("Give words to search for in query, or a person in from, or a date");
  }
  if (from !== undefined && !/[\p{L}\p{N}]/u.test(from)) {
    throw new ArgumentError("from has to be the name or address of a person");
  }
  return { query, from, range, kind, accountId, page: readPage(params) };
}

const READ_OPERATIONS: Readonly<Record<string, Operation>> = {
  ...OVERVIEW_OPERATIONS,
  look: async (scoped, params) => {
    const { text, amount } = await writeNeedsMeNow(scoped, readText(params, "more"));
    return { ok: true, data: text, use: describeCatchUp(amount) };
  },
  "inbox.list": (scoped, params) => {
    const { items, nextOffset } = scoped.listInbox(readPage(params));
    return { ok: true, data: { items, nextOffset }, use: describeList("inbox", items.length) };
  },
  search: async (scoped, params) => {
    const search = readSearch(scoped, params);
    const account = scoped.accounts.find(({ id }) => id === search.accountId)?.name;
    return { ok: true, data: await scoped.search(search), use: describeSearch(search, account) };
  },
  read: (scoped, params) => {
    const item = scoped.read(readRequest(params));
    if (item === undefined) {
      return {
        ok: false,
        code: "notFound",
        message: "Nothing with that id is available. Ask for a new id with search or a list",
      };
    }
    const note = item.kind === "chat" ? describeOutOfDate(scoped, [item.accountId]) : undefined;
    return { ok: true, data: item, use: describeRead(item), note };
  },
  readAttachment,
  "chats.list": (scoped, params) => {
    const { items: chats, nextOffset } = scoped.listChats(readPage(params));
    return { ok: true, data: { chats, nextOffset }, use: describeList("chats", chats.length) };
  },
};

const DRAFT_PROBLEMS = {
  notFound: { ok: false, code: "notFound", message: "Nothing with that id can be answered" },
  unknownMessage: {
    ok: false,
    code: "notFound",
    message:
      "This id does not say which message you mean. For mail, search again and use its new id. In a channel, use the id of a message that somebody else wrote. In the chat the person has with themselves, they have to write something first",
  },
  notAllowedHere: {
    ok: false,
    code: "forbidden",
    message: "You may only read this account. Ask for more with request_access (airdust ask)",
  },
  alreadyWaiting: invalid(
    "Your draft for this conversation is still waiting for the person to look at it",
  ),
  alreadyAnswered: invalid(
    "This message has an answer already or is not the last one of its conversation, so an answer is only possible as a draft",
  ),
  noRecipient: invalid("This mail has no address to answer"),
  incomplete: invalid(
    "Apple Mail has not loaded all of this mail, so who to answer is not certain. Leave a draft with draft_reply",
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
    message:
      "You may not send from this account. Leave a draft, or ask with request_access (airdust ask)",
  },
  unknownRecipient: {
    ok: false,
    code: "forbidden",
    message:
      "You may only send to people the person has written to before, so nothing was sent. Leave a draft with draft_reply",
  },
  sendingOff: {
    ok: false,
    code: "forbidden",
    message:
      "Sending is turned off in Airdust, so nothing was sent. Leave a draft with draft_reply, or ask the person to turn sending on in Settings",
  },
} as const;

const SEND_OPERATIONS: Readonly<Record<string, Operation>> = {
  "replies.send": (scoped, params) => {
    const text = readMessageText(params);
    const outcome = scoped.messages.sendReply(readId(params, "the message to answer"), text);
    if (!outcome.ok) return SEND_PROBLEMS[outcome.problem];
    const { id, accountId, to, subject } = outcome;
    const state = "goes out in one minute, unless the person or you stop it";
    const finished = scoped.messages.finishText(outcome, text);
    const data = { id, accountId, to, subject, text: finished, state };
    return { ok: true, data, use: describeReply(outcome) };
  },
};

const DRAFT_OPERATIONS: Readonly<Record<string, Operation>> = {
  "drafts.reply": (scoped, params) => {
    const text = readMessageText(params);
    const outcome = scoped.messages.draftReply(readId(params, "the message to answer"), text);
    if (!outcome.ok) return DRAFT_PROBLEMS[outcome.problem];
    const { id, accountId, to, subject } = outcome;
    const state = "waiting for the person to approve it";
    const data = {
      id,
      accountId,
      to,
      subject,
      text: scoped.messages.finishText(outcome, text),
      state,
    };
    return { ok: true, data, use: describeDraft(outcome) };
  },
  "drafts.message": draftMessage,
};

/** What a connection can always do with what it wrote itself, also when it may write no more. */
const OWN_OPERATIONS: Readonly<Record<string, Operation>> = {
  "messages.status": showOwnMessage,
  "messages.withdraw": withdrawOwnMessage,
};

const describeConnection: Operation = (scoped) => {
  const { connectionId, level } = scoped;
  const accounts = scoped.accounts.map((account) => ({
    id: account.id,
    name: account.name,
    level: scoped.levelIn(account.id),
    lastReadAt: scoped.readState(account).lastReadAt,
  }));
  return { ok: true, data: { connectionId, level, access: ACCESS_NOTES[level], accounts } };
};

const KNOWN_ARGUMENTS: Readonly<Record<string, ReadonlyArray<string>>> = {
  look: ["more"],
  catchUp: ["since", "limit"],
  person: ["who", "limit"],
  "inbox.list": ["limit", "offset"],
  search: ["query", "from", "after", "before", "kind", "account", "limit", "offset"],
  read: ["id", "limit", "offset", "full"],
  readAttachment: ["id", "name", "offset"],
  "chats.list": ["limit", "offset"],
  "calendar.list": ["from", "to", "busy", "limit", "offset"],
  "drafts.reply": ["id", "text"],
  "drafts.message": ["to", "subject", "text", "account"],
  "replies.send": ["id", "text"],
  "messages.status": ["id"],
  "messages.withdraw": ["id"],
};

function findOperation(name: string): Operation | undefined {
  if (Object.hasOwn(OWN_OPERATIONS, name)) return OWN_OPERATIONS[name];
  if (Object.hasOwn(READ_OPERATIONS, name)) return READ_OPERATIONS[name];
  if (Object.hasOwn(DRAFT_OPERATIONS, name)) return DRAFT_OPERATIONS[name];
  return Object.hasOwn(SEND_OPERATIONS, name) ? SEND_OPERATIONS[name] : undefined;
}

/** Has the ids of a call stand for what they are short for. */
function withWholeIds(scoped: ScopedDb, params: Record<string, unknown>): Record<string, unknown> {
  const whole = ["id", "to"].flatMap((key) => {
    const value = params[key];
    return typeof value === "string" ? [[key, scoped.resolveId(value.trim())]] : [];
  });
  return { ...params, ...Object.fromEntries(whole) };
}

async function runOperation(
  { name, run }: { readonly name: string; readonly run: Operation },
  scoped: ScopedDb,
  params: Record<string, unknown>,
): Promise<LocalAccessResult> {
  try {
    refuseUnknownArguments(params, KNOWN_ARGUMENTS[name] ?? []);
    const outcome = await run(scoped, withWholeIds(scoped, params));
    const note = describeOutOfDateChats(scoped, name, params);
    if (!outcome.ok) {
      const isSure = outcome.code !== "notFound" || note === undefined;
      return isSure ? outcome : { ...outcome, message: `${outcome.message}. ${note}` };
    }
    scoped.recordUse(outcome.use);
    return { ok: true, data: outcome.data, note: outcome.note ?? note };
  } catch (error) {
    if (error instanceof ArgumentError) return invalid(error.message);
    throw error;
  }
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
      message:
        "This token is not valid, or its access was revoked. Run connect with the same airdust program to ask again",
    };
  }
  if (options.operation === "whoami") {
    return runOperation({ name: "whoami", run: describeConnection }, scoped, options.params);
  }
  const operation = findOperation(options.operation);
  if (operation === undefined) {
    return { ok: false, code: "notFound", message: `Unknown operation: ${options.operation}` };
  }
  if (scoped.accounts.length === 0) {
    return {
      ok: false,
      code: "forbidden",
      message: "No accounts are switched on for you. Ask with request_access (airdust ask)",
    };
  }
  if (Object.hasOwn(DRAFT_OPERATIONS, options.operation) && scoped.level === "read") {
    return {
      ok: false,
      code: "forbidden",
      message: "You may only read. Ask to write drafts with request_access (airdust ask)",
    };
  }
  if (Object.hasOwn(SEND_OPERATIONS, options.operation) && scoped.level !== "write") {
    return {
      ok: false,
      code: "forbidden",
      message:
        "You may not send by yourself. Leave a draft, or ask with request_access (airdust ask)",
    };
  }
  return runOperation({ name: options.operation, run: operation }, scoped, options.params);
}
