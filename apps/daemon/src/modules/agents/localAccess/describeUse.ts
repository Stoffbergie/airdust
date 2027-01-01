import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";

import { isMe } from "../../search/searchNarrowing.ts";
import type { TimeRange } from "../../search/searchTimeWords.ts";
import { formatLocalIso, type ScopedItem } from "../scoped/ScopedItem.ts";
import type { SearchRequest } from "../scoped/scopedSearch.ts";
import {
  type AgentUse,
  describeSending,
  READ_A_FILE,
  CHANGED_A_DRAFT,
  WROTE_A_DRAFT,
} from "../store/AgentActivity.ts";

const MAX_TITLE_LENGTH = 80;

function shorten(text: string): string {
  return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH)}…` : text;
}

function count(amount: number, singular: string): string {
  return `${String(amount)} ${amount === 1 ? singular : `${singular}s`}`;
}

const LISTS = {
  inbox: { title: "Chats", singular: "item" },
  chats: { title: "Chats", singular: "chat" },
  calendar: { title: "Calendar", singular: "event" },
} as const;

const KIND_NAMES = {
  mail: "mail",
  chat: "chats",
  event: "events",
  note: "notes",
  reminder: "reminders",
  file: "files",
} as const;

/** Describes a list request, such as `Chats`, `Looked at 12 items`. */
export function describeList(section: keyof typeof LISTS, amount: number): AgentUse {
  const { title, singular } = LISTS[section];
  return { title, description: `Looked at ${count(amount, singular)}`, section };
}

/** What a request for busy times is called in the activity of a connection. */
export const LOOKED_AT_BUSY_TIMES: AgentUse = {
  title: "Calendar",
  description: "Looked at when you are busy",
  section: "calendar",
};

/** Describes a summary of what is new, who waits and what is on today. */
export function describeCatchUp(amount: number): AgentUse {
  return {
    title: "What is new",
    description: `Looked at ${count(amount, "item")}`,
    section: "inbox",
  };
}

function formatDay(timestampMs: number): string {
  return formatLocalIso(timestampMs).slice(0, 10);
}

/** Where and about whom a search was, by the names that were given. */
interface SearchedPlaces {
  readonly account?: string | undefined;
  readonly person?: string | undefined;
  readonly chat?: string | undefined;
  readonly hasLink?: boolean | undefined;
  readonly hasFile?: boolean | undefined;
  readonly fileType?: string | undefined;
}

function describeRange({ fromMs, toMs }: TimeRange): ReadonlyArray<string> {
  return [
    fromMs > 0 ? `since ${formatDay(fromMs)}` : "",
    toMs < Number.MAX_SAFE_INTEGER ? `before ${formatDay(toMs)}` : "",
  ];
}

/** Says whom and where a search was about. */
function describePlaces(
  { query, from = "" }: Pick<SearchRequest, "query" | "from">,
  { person, chat }: SearchedPlaces,
): ReadonlyArray<string> {
  const isToThem = person !== undefined && isMe(from);
  const isInTitle = query === "" && person === undefined;
  const isFromNoted = from !== "" && !isInTitle && !isToThem;
  return [
    person === undefined ? "" : `${isToThem ? "to" : "with"} ${person}`,
    chat === undefined ? "" : `in ${chat}`,
    isFromNoted ? `from ${from}` : "",
  ];
}

/** Says what the results had to be or have. */
function describeContents(
  kind: SearchRequest["kind"],
  { fileType, hasLink, hasFile }: SearchedPlaces,
): ReadonlyArray<string> {
  return [
    kind === undefined ? "" : `only ${KIND_NAMES[kind]}`,
    fileType === undefined ? "" : `only ${fileType}`,
    hasLink === true ? "only with links" : "",
    hasFile === true ? "only with files" : "",
  ];
}

/** Describes a search by its words, and by what it was limited to besides them. */
export function describeSearch(
  request: Omit<SearchRequest, "page">,
  places: SearchedPlaces = {},
): AgentUse {
  const { query, from, range, kind } = request;
  const { account, person, chat } = places;
  const limits = [
    ...describePlaces(request, places),
    ...(range === undefined ? [] : describeRange(range)),
    ...describeContents(kind, places),
    account === undefined ? "" : `in ${account}`,
  ].filter((limit) => limit !== "");
  return {
    title: shorten(query || person || from || chat || "Everything"),
    description: ["Searched for this", ...limits].join(", "),
  };
}

/** Describes a written draft and points to where it waits. */
export function describeDraft(draft: {
  readonly id: string;
  readonly accountId: string;
  readonly subject: string;
}): AgentUse {
  return {
    title: shorten(draft.subject),
    description: WROTE_A_DRAFT,
    section: "inbox",
    accountId: draft.accountId,
    inboxId: draft.id,
  };
}

/** Describes a draft that was changed and points to where it waits. */
export function describeChangedDraft(draft: Parameters<typeof describeDraft>[0]): AgentUse {
  return { ...describeDraft(draft), description: CHANGED_A_DRAFT };
}

/** What goes out by itself, and where it is shown. */
interface SentByItself {
  readonly id: string;
  readonly accountId: string;
  readonly subject: string;
  readonly to: string;
  readonly outboxId: string;
  readonly mailInboxId?: string | undefined;
  readonly channelId?: string | undefined;
}

function describeSent(reply: SentByItself, what: "reply" | "message" | "reaction"): AgentUse {
  if (reply.channelId !== undefined) {
    return {
      title: shorten(reply.to),
      description: describeSending(what),
      section: "chats",
      accountId: reply.accountId,
      channelId: reply.channelId,
      outboxId: reply.outboxId,
    };
  }
  const [first, ...others] = parseMailAddresses(reply.to).addresses;
  const more = others.length > 0 ? ` and ${String(others.length)} more` : "";
  return {
    title: shorten(reply.subject),
    description: describeSending(what, `${first?.name || first?.address || reply.to}${more}`),
    section: reply.mailInboxId === undefined ? "agents" : "inbox",
    accountId: reply.accountId,
    inboxId: reply.mailInboxId,
    outboxId: reply.outboxId,
  };
}

/** Describes a reply that goes out by itself and points to its conversation. */
export function describeReply(reply: SentByItself): AgentUse {
  return describeSent(reply, "reply");
}

/** Describes a new message that goes out by itself and points to it. */
export function describeSentMessage(message: SentByItself): AgentUse {
  return describeSent(message, "message");
}

/** Describes a reaction that goes out by itself and points to its chat. */
export function describeSentReaction(reaction: SentByItself): AgentUse {
  return describeSent(reaction, "reaction");
}

/** Describes an event that is added by itself and points to it in the outbox. */
export function describeSentEvent(event: {
  readonly accountId: string;
  readonly subject: string;
  readonly people: ReadonlyArray<string>;
  readonly outboxId: string;
}): AgentUse {
  const [first, ...others] = event.people;
  const more = others.length > 0 ? ` and ${String(others.length)} more` : "";
  return {
    title: shorten(event.subject),
    description: first === undefined ? "Added an event" : `Added an event with ${first}${more}`,
    section: "agents",
    accountId: event.accountId,
    outboxId: event.outboxId,
  };
}

function describeAmount(item: ScopedItem): string {
  const messages = Array.isArray(item["messages"]) ? item["messages"].length : 1;
  switch (item.kind) {
    case "chat":
      return count(messages, "message");
    case "mail":
      return count(messages, "mail");
    case "event":
    case "note":
    case "reminder":
    case "draft":
      return `this ${item.kind}`;
  }
}

/** Describes a file that was read and points to the conversation it is in. */
export function describeReadFile(item: ScopedItem, name: string): AgentUse {
  return { ...describeRead(item), title: shorten(name), description: READ_A_FILE };
}

/** Describes an opened item and points back to it. */
export function describeRead(item: ScopedItem): AgentUse {
  const use = {
    title: shorten(item.title),
    description: `Read ${describeAmount(item)}`,
    accountId: item.accountId,
  };
  if (item.kind === "chat") return { ...use, section: "chats", channelId: item.id };
  return { ...use, section: item.kind === "event" ? "calendar" : "inbox", inboxId: item.id };
}
