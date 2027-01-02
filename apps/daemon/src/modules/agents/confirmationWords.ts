import type { AgentLevel, AgentRights } from "@airdust/contracts";
import { AGENT_LEVELS, isCalendarId, levelOf } from "@airdust/shared/agents/agentRights";

import type { GrantableAccount } from "./store/AgentConnectionQueries.ts";

/** Counts may take it past this. MacOS cuts off after 512, without a sign that there is more. */
const PREFERRED_LENGTH = 300;
/** How many accounts to name where there is room. More become a count, as the window lists them. */
const MOST_NAMED = [2, 1, 0] as const;

const list = new Intl.ListFormat("en");

/** What one connection is about to get. */
export interface Grant {
  readonly kind: "connect" | "restore" | "widen";
  readonly name: string;
  /** Only what it does not have yet. */
  readonly added: AgentRights;
}

/** Finds accounts by their ids, including ones that are not there any more. */
type FindAccounts = (ids: ReadonlyArray<string>) => ReadonlyArray<GrantableAccount>;

interface Naming {
  readonly findAccounts: FindAccounts;
  readonly mostNamed: number;
}

/** Leaves out what could end a quotation or turn the words around. */
export function sanitizeLabel(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text
    .replace(/[\x00-\x1f\x7f"“”\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
}

const STATE_NOTES = { on: "", off: " (off now)", gone: " (no longer set up)" };

function nameAccount({ id, name, calendar, isPrivate, state }: GrantableAccount): string {
  const quoted = `"${sanitizeLabel(calendar?.name ?? name, id)}"`;
  const note = STATE_NOTES[state];
  const secrecy = isPrivate ? "private " : "";
  if (calendar === undefined) return `${secrecy}${quoted}${note}`;
  const owner = sanitizeLabel(calendar.owner.replace(/[()]/g, ""), "");
  return `the ${secrecy}calendar ${quoted}${owner === "" ? "" : ` (${owner})`}${note}`;
}

function countAccounts(accounts: ReadonlyArray<GrantableAccount>): string {
  const count = (isCounted: (account: GrantableAccount) => boolean) =>
    accounts.filter(isCounted).length;
  const total = accounts.length;
  const noun = accounts.every(({ id }) => isCalendarId(id)) ? "calendar" : "account";
  const nouns = total === 1 ? noun : `${noun}s`;
  const privateCount = count(({ isPrivate }) => isPrivate);
  const offCount = count(({ state }) => state === "off");
  const goneCount = count(({ state }) => state === "gone");
  const notes = [
    ...(privateCount > 0 && privateCount < total
      ? [`${String(privateCount)} of them private`]
      : []),
    ...(offCount > 0 ? [`${String(offCount)} off now`] : []),
    ...(goneCount > 0 ? [`${String(goneCount)} no longer set up`] : []),
  ];
  const subject = `${String(total)} ${privateCount === total ? "private " : ""}${nouns}`;
  return notes.length === 0 ? subject : `${subject} (${notes.join(", ")})`;
}

/** Says everything that is new, the most it can do first. Empty when nothing is. */
function describeAdded(
  { read, draft, write }: AgentRights,
  { findAccounts, mostNamed }: Naming,
): string {
  const describe = (ids: ReadonlyArray<string>) => {
    const accounts = findAccounts(ids);
    return ids.length <= mostNamed
      ? list.format(accounts.map(nameAccount))
      : countAccounts(accounts);
  };
  const messaging = write.filter((id) => !isCalendarId(id));
  const calendars = write.filter(isCalendarId);
  const drafting = draft.filter((id) => !write.includes(id));
  const writing = [
    ...(messaging.length > 0 ? [`send messages by itself from ${describe(messaging)}`] : []),
    ...(calendars.length > 0
      ? [`add events and invite people by itself in ${describe(calendars)}`]
      : []),
    ...(drafting.length > 0 ? [`write drafts in ${describe(drafting)}`] : []),
  ];
  const written = new Set([...write, ...drafting]);
  const isReadSame = read.length === written.size && read.every((id) => written.has(id));
  const reading = isReadSame
    ? `read ${read.length === 1 ? "it" : "them"}`
    : `read ${describe(read)}`;
  return [...writing, ...(read.length > 0 ? [reading] : [])].join(", and ");
}

function describeGrant({ kind, name, added }: Grant, naming: Naming): string {
  const abilities = describeAdded(added, naming);
  if (kind === "widen") return `let “${name}” ${abilities}`;
  const isEmpty = abilities === "";
  return `${kind} “${name}” ${isEmpty ? "with no account access" : `and let it ${abilities}`}`;
}

/** Puts together what several connections get, where naming each with its own would be cut off. */
function describeTogether(grants: ReadonlyArray<Grant>, naming: Naming): string {
  const collect = (right: AgentLevel) => [...new Set(grants.flatMap(({ added }) => added[right]))];
  const all = { read: collect("read"), draft: collect("draft"), write: collect("write") };
  const abilities = describeAdded(all, naming);
  const agents = `${String(grants.length)} agents`;
  const isConnecting = grants.every(({ kind }) => kind === "connect");
  const someOfThem = "let one or more of them";
  return isConnecting
    ? `connect ${agents}, and ${someOfThem} ${abilities}`
    : `give ${agents} more, and ${someOfThem} ${abilities}`;
}

/**
 * Says what the owner is about to allow, in words that macOS shows whole. The most far-reaching
 * comes first. Names give way to counts where there are many, and never what it may do with them.
 */
export function describeGrants(grants: ReadonlyArray<Grant>, findAccounts: FindAccounts): string {
  const byReach = grants.toSorted(
    (one, other) =>
      AGENT_LEVELS.indexOf(levelOf(other.added)) - AGENT_LEVELS.indexOf(levelOf(one.added)),
  );
  const each = MOST_NAMED.map((mostNamed) =>
    byReach.map((grant) => describeGrant(grant, { findAccounts, mostNamed })).join("; and "),
  );
  const together =
    grants.length > 1
      ? MOST_NAMED.map((mostNamed) => describeTogether(grants, { findAccounts, mostNamed }))
      : [];
  const wordings = [...each, ...together];
  return (
    wordings.find((words) => words.length <= PREFERRED_LENGTH) ??
    wordings[wordings.length - 1] ??
    ""
  );
}
