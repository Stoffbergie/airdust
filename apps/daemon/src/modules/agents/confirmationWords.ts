import type { AgentRights } from "@airdust/contracts";
import { isCalendarId } from "@airdust/shared/agents/agentRights";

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
  const owner = sanitizeLabel(calendar.owner.replaceAll("(", "[").replaceAll(")", "]"), "");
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

const isMessaging = (id: string) => !isCalendarId(id);

function findDrafting({ draft, write }: AgentRights): ReadonlyArray<string> {
  return draft.filter((id) => !write.includes(id));
}

function readsWhatItWrites(added: AgentRights): boolean {
  const written = new Set([...added.write, ...added.draft]);
  return added.read.length === written.size && added.read.every((id) => written.has(id));
}

/** Says everything that is new, the most it can do first. Empty when nothing is. */
function describeAdded(grants: ReadonlyArray<Grant>, { findAccounts, mostNamed }: Naming): string {
  const collect = (pick: (added: AgentRights) => ReadonlyArray<string>) => [
    ...new Set(grants.flatMap(({ added }) => pick(added))),
  ];
  const describe = (words: string, ids: ReadonlyArray<string>) => {
    if (ids.length === 0) return [];
    const accounts = findAccounts(ids);
    const isNamed = ids.length <= mostNamed;
    return [
      `${words} ${isNamed ? list.format(accounts.map(nameAccount)) : countAccounts(accounts)}`,
    ];
  };
  const reading = collect(({ read }) => read);
  const isReadSame = reading.length > 0 && grants.every(({ added }) => readsWhatItWrites(added));
  return [
    ...describe(
      "send messages by itself from",
      collect(({ write }) => write.filter(isMessaging)),
    ),
    ...describe(
      "add events and invite people by itself in",
      collect(({ write }) => write.filter(isCalendarId)),
    ),
    ...describe("write drafts in", collect(findDrafting)),
    ...(isReadSame ? [`read ${reading.length === 1 ? "it" : "them"}`] : describe("read", reading)),
  ].join(", and ");
}

function describeGrant(grant: Grant, naming: Naming): string {
  const { kind, name } = grant;
  const abilities = describeAdded([grant], naming);
  if (kind === "widen") return `let “${name}” ${abilities}`;
  const isEmpty = abilities === "";
  return `${kind} “${name}” ${isEmpty ? "with no account access" : `and let it ${abilities}`}`;
}

/** Puts together what several connections get, where naming each with its own would be cut off. */
function describeTogether(grants: ReadonlyArray<Grant>, naming: Naming): string {
  const newcomers = grants.filter(({ kind }) => kind === "connect").length;
  const others = grants.length - newcomers;
  const count = (agents: number) => `${String(agents)} ${agents === 1 ? "agent" : "agents"}`;
  return [
    ...(newcomers > 0 ? [`connect ${count(newcomers)}`] : []),
    ...(others > 0 ? [`give ${count(others)} more`] : []),
    `and let one or more of them ${describeAdded(grants, naming)}`,
  ].join(", ");
}

/** Higher the further it goes, in the order the words have. */
function rankReach({ added }: Grant): number {
  if (added.write.some(isMessaging)) return 3;
  if (added.write.length > 0) return 2;
  return added.draft.length > 0 ? 1 : 0;
}

/**
 * Says what the owner is about to allow, in words that macOS shows whole. The most far-reaching
 * comes first. Names give way to counts where there are many, and never what it may do with them.
 */
export function describeGrants(grants: ReadonlyArray<Grant>, findAccounts: FindAccounts): string {
  const byReach = grants.toSorted((one, other) => rankReach(other) - rankReach(one));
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
