// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { ScopedDb } from "../scoped/ScopedDb.ts";
import type { AgentUse } from "../store/AgentActivity.ts";
import { ArgumentError, readPage, readRequest, refuseUnknownArguments } from "./callArguments.ts";
import { describeList, describeRead } from "./describeUse.ts";
import { editDraft, OWN_OPERATIONS } from "./draftEdit.ts";
import { EVENT_DRAFTS, EVENT_SENDS } from "./eventChange.ts";
import { look, writeRights } from "./look/look.ts";
import { openItems } from "./look/openItems.ts";
import { draftMessage, sendMessage } from "./newMessage.ts";
import { describeOutOfDate, describeOutOfDateChats } from "./outOfDate.ts";
import { OVERVIEW_OPERATIONS } from "./overviewOperations.ts";
import { draftReaction, sendReaction } from "./reaction.ts";
import { readAttachment } from "./readAttachment.ts";
import { draftReply, sendReply } from "./reply.ts";
import { search } from "./search.ts";
import { describeSendingIn } from "./sendingNotes.ts";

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

const READ_OPERATIONS: Readonly<Record<string, Operation>> = {
  ...OVERVIEW_OPERATIONS,
  look,
  open: openItems,
  "inbox.list": (scoped, params) => {
    const { items, nextOffset } = scoped.listInbox(readPage(params));
    return { ok: true, data: { items, nextOffset }, use: describeList("inbox", items.length) };
  },
  search,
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

/** What `whoami` says a connection may do besides sending. */
const ACCESS_NOTES = {
  read: "read only",
  draft: "read, and write drafts the person approves",
  write: "read, write drafts",
} as const;

const SEND_OPERATIONS: Readonly<Record<string, Operation>> = {
  "replies.send": sendReply,
  "messages.send": sendMessage,
  "reactions.send": sendReaction,
  ...EVENT_SENDS,
};

const DRAFT_OPERATIONS: Readonly<Record<string, Operation>> = {
  "drafts.reply": draftReply,
  "drafts.message": draftMessage,
  "drafts.reaction": draftReaction,
  "drafts.edit": editDraft,
  ...EVENT_DRAFTS,
};

const describeConnection: Operation = (scoped) => {
  const { connectionId, level } = scoped;
  const accounts = scoped.accounts.map((account) => ({
    id: account.id,
    name: account.name,
    level: scoped.levelIn(account.id),
    lastReadAt: scoped.readState(account).lastReadAt,
  }));
  const sending = level === "write" ? `, and ${describeSendingIn(scoped)}` : "";
  const access = `${ACCESS_NOTES[level]}${sending}`;
  return { ok: true, data: { connectionId, level, access, accounts } };
};

const KNOWN_ARGUMENTS: Readonly<Record<string, ReadonlyArray<string>>> = {
  look: ["q"],
  open: ["ids"],
  catchUp: ["since", "limit"],
  person: ["who", "limit"],
  "inbox.list": ["limit", "offset"],
  search: ["query", "from", "after", "before", "kind", "account", "limit", "offset"],
  read: ["id", "limit", "offset", "full"],
  readAttachment: ["id", "name", "offset"],
  "chats.list": ["limit", "offset"],
  "calendar.list": ["from", "to", "busy", "limit", "offset"],
  "drafts.reply": ["id", "text", "files", "tone"],
  "drafts.message": ["to", "subject", "text", "account", "files", "tone"],
  "drafts.reaction": ["id", "emoji", "remove"],
  "drafts.event": ["to", "subject", "text", "account", "start", "end", "place", "teams"],
  "drafts.eventChange": ["id", "subject", "text", "start", "end", "place"],
  "drafts.edit": ["id", "text", "files", "subject", "start", "end", "place", "version"],
  "events.send": ["to", "subject", "text", "account", "start", "end", "place", "teams"],
  "replies.send": ["id", "text", "files", "tone"],
  "messages.send": ["to", "subject", "text", "account", "files", "tone"],
  "reactions.send": ["id", "emoji", "remove"],
  "messages.status": ["id"],
  "messages.withdraw": ["id"],
};

function findOperation(name: string): Operation | undefined {
  if (Object.hasOwn(OWN_OPERATIONS, name)) return OWN_OPERATIONS[name];
  if (Object.hasOwn(READ_OPERATIONS, name)) return READ_OPERATIONS[name];
  if (Object.hasOwn(DRAFT_OPERATIONS, name)) return DRAFT_OPERATIONS[name];
  return Object.hasOwn(SEND_OPERATIONS, name) ? SEND_OPERATIONS[name] : undefined;
}

/** Has the ids of a call, of what to open and of the chat to write in, stand for the whole ones. */
function withWholeIds(scoped: ScopedDb, params: Record<string, unknown>): Record<string, unknown> {
  const resolve = (id: unknown) => (typeof id === "string" ? scoped.resolveId(id.trim()) : id);
  const { id, to } = params;
  return {
    ...params,
    ...(id !== undefined && { id: resolve(id) }),
    ...(to !== undefined && { to: resolve(to) }),
  };
}

const OWN_DRAFT_ID = /^draft-agent-/;

/** Gives the short id of a draft that an answer is about, as all other answers have short ids. */
function withShortId(scoped: ScopedDb, data: unknown): unknown {
  if (typeof data !== "object" || data === null || !("id" in data)) return data;
  const id = String(data.id);
  return OWN_DRAFT_ID.test(id) ? { ...data, id: scoped.shortenId("draft", id) } : data;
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
    return {
      ok: true,
      data: withShortId(scoped, outcome.data),
      note: outcome.note ?? note,
    };
  } catch (error) {
    if (error instanceof ArgumentError || error instanceof KnownFailure) {
      return invalid(error.message);
    }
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
  if (scoped.accounts.length === 0) {
    return {
      ok: false,
      code: "forbidden",
      message: "No accounts are switched on for you. Ask with request_access (airdust ask)",
    };
  }
  if (options.operation === "rights") return { ok: true, data: writeRights(scoped) };
  const operation = findOperation(options.operation);
  if (operation === undefined) {
    return { ok: false, code: "notFound", message: `Unknown operation: ${options.operation}` };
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
