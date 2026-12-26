import type { AgentUse } from "../store/AgentActivity.ts";
import type { ScopedItem } from "../store/ScopedItem.ts";

const MAX_TITLE_LENGTH = 80;

function shorten(text: string): string {
  return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH)}…` : text;
}

/** Describes a list request, such as `Listed 12 inbox items`. */
export function describeList(count: number, singular: string): AgentUse {
  return { description: `Listed ${String(count)} ${count === 1 ? singular : `${singular}s`}` };
}

/** Describes a search request by its words. */
export function describeSearch(query: string): AgentUse {
  return { description: `Searched for “${shorten(query)}”` };
}

/** Describes a written draft and points to where it waits. */
export function describeDraft(draft: {
  readonly id: string;
  readonly accountId: string;
  readonly subject: string;
}): AgentUse {
  return {
    description: `Wrote a draft for “${shorten(draft.subject)}”`,
    section: "inbox",
    accountId: draft.accountId,
    inboxId: draft.id,
  };
}

/** Describes an opened item and points back to it. */
export function describeRead(item: ScopedItem): AgentUse {
  const description = `Read ${item.kind} “${shorten(item.title)}”`;
  if (item.kind === "chat") {
    return { description, section: "chats", channelId: item.id };
  }
  return {
    description,
    section: item.kind === "event" ? "calendar" : "inbox",
    accountId: item.accountId,
    inboxId: item.id,
  };
}
