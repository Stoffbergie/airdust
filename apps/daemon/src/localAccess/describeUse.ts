import { type AgentUse, WROTE_A_DRAFT } from "../store/AgentActivity.ts";
import type { ScopedItem } from "../store/ScopedItem.ts";

const MAX_TITLE_LENGTH = 80;

function shorten(text: string): string {
  return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH)}…` : text;
}

function count(amount: number, singular: string): string {
  return `${String(amount)} ${amount === 1 ? singular : `${singular}s`}`;
}

const LISTS = {
  inbox: { title: "Inbox", singular: "item" },
  chats: { title: "Chats", singular: "chat" },
  calendar: { title: "Calendar", singular: "event" },
} as const;

/** Describes a list request, such as `Inbox`, `Looked at 12 items`. */
export function describeList(section: keyof typeof LISTS, amount: number): AgentUse {
  const { title, singular } = LISTS[section];
  return { title, description: `Looked at ${count(amount, singular)}`, section };
}

/** Describes a search request by its words. */
export function describeSearch(query: string): AgentUse {
  return { title: shorten(query), description: "Searched for this" };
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
