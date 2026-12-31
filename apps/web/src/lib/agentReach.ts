import type { AgentChange, AgentLevel, AgentRights } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";
import {
  canWriteIn,
  findSendingKind,
  levelInAccount,
  type SendingKind,
} from "@airdust/shared/agentRights";

import { type AccountGroup, isSideCalendar } from "./accountGroups.ts";
import type { AccountSummary } from "./workspaceTypes.ts";

type Accounts = ReadonlyArray<AccountSummary>;

/** How far an agent gets in an account, or that it cannot see it. */
export type Reach = "off" | AgentLevel;

const REACH_CHOICES: ReadonlyArray<{ readonly id: Reach; readonly name: string }> = [
  { id: "off", name: "Off" },
  { id: "read", name: "Read" },
  { id: "draft", name: "Draft" },
  { id: "write", name: "Send" },
];

const REACH_ORDER = REACH_CHOICES.map(({ id }) => id);

/** Those of these accounts that an agent can see. */
export function findOpen(rights: AgentRights, accounts: Accounts): Accounts {
  const readIds = new Set(rights.read);
  return accounts.filter(({ id }) => readIds.has(id));
}

function rank(reach: Reach): number {
  return REACH_ORDER.indexOf(reach);
}

/** The furthest an agent gets in any of these accounts. */
function findReach(rights: AgentRights, accounts: Accounts): Reach {
  const reaches = findOpen(rights, accounts).map(({ id }) => levelInAccount(rights, id));
  return REACH_ORDER.findLast((reach) => reaches.some((one) => one === reach)) ?? "off";
}

/**
 * How far an agent gets in all of these accounts that it sees, or null when that differs. What can
 * only be read does not count beside what can be written in.
 */
export function findSharedReach(rights: AgentRights, accounts: Accounts): Reach | null {
  const open = findOpen(rights, accounts);
  const answering = open.filter(canWriteIn);
  const counted = answering.length > 0 ? answering : open;
  const [shared, ...others] = new Set(counted.map(({ id }) => levelInAccount(rights, id)));
  return others.length > 0 ? null : (shared ?? "off");
}

/** What an account is for: all of it but birthdays and holidays, unless it has nothing else. */
function findMain(accounts: Accounts): Accounts {
  const main = accounts.filter((account) => !isSideCalendar(account));
  return main.length > 0 ? main : accounts;
}

/** What an agent has already and what it asks for, between which the person can choose. */
export interface ReachLimits {
  readonly before: AgentRights;
  readonly wanted: AgentRights;
}

/**
 * What can be chosen for these accounts. Only mail, chats and calendars that take changes can be
 * written in, and nothing more can be given where Airdust itself is switched off. What an agent has
 * already is shown also when an account takes no changes any more.
 */
export function offerReach(rights: AgentRights, accounts: Accounts, limits?: ReachLimits) {
  const answering = accounts.filter(canWriteIn);
  const now = findReach(rights, accounts);
  const isWriting = answering.length > 0 || rank(now) > rank("read");
  const offered = isWriting ? REACH_CHOICES : REACH_CHOICES.slice(0, 2);
  const lowest = limits === undefined ? rank("off") : rank(findReach(limits.before, accounts));
  const highest = limits === undefined ? rank("write") : rank(findReach(limits.wanted, accounts));
  return offered.slice(lowest, highest + 1).map(({ id, name }) => {
    const usable = id === "read" ? findMain(accounts) : answering;
    const isKept = rank(id) < rank(now) || id === findSharedReach(rights, accounts);
    const isOffered = isKept || usable.some(({ enabled }) => enabled);
    return { id, name, isDisabled: !isOffered };
  });
}

/**
 * The change that gives these accounts a reach. Apps that were off stay off, unless all were, or
 * all that can be written in when the agent gets to write. All that is asked for comes back then.
 */
export function changeReach(
  rights: AgentRights,
  accounts: Accounts,
  reach: Reach,
  limits?: ReachLimits,
): AgentChange {
  const open = findOpen(rights, accounts);
  const ids = (chosen: Accounts) => chosen.map(({ id }) => id);
  if (reach === "off") return { right: "read", accountIds: ids(open), enabled: false };
  const usual =
    limits === undefined
      ? findMain(accounts).filter(({ enabled }) => enabled)
      : findOpen(limits.wanted, accounts);
  const canAnswer = (account: AccountSummary) => account.enabled && canWriteIn(account);
  const isRaised = rank(reach) > rank(findReach(rights, accounts));
  const needsAnswering = isRaised && reach !== "read" && !open.some(canAnswer);
  const needed = needsAnswering ? usual.filter(canAnswer) : [];
  return { level: reach, accountIds: ids(open.length > 0 ? [...open, ...needed] : usual) };
}

const PART_NAMES: Record<Exclude<AccountSummary["source"], "calendar">, string> = {
  mail: "mail",
  teams: "Teams chats",
  slack: "Slack chats",
  notes: "notes",
  reminders: "reminders",
  whatsapp: "WhatsApp",
  safari: "Safari",
};

function capitalise(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** What one part of an account is called. A calendar goes by its own name. */
export function namePart({ source, displayName }: AccountSummary): string {
  return source === "calendar" ? displayName : capitalise(PART_NAMES[source]);
}

function nameCalendars(calendars: Accounts): ReadonlyArray<string> {
  const [first] = calendars;
  if (first === undefined) return [];
  if (calendars.length > 1) return [`${String(calendars.length)} calendars`];
  return [`the calendar ${first.displayName}`];
}

const PART_LIST = new Intl.ListFormat("en-GB");

/** Names what an agent can see of an account or, when that is nothing, what there would be. */
export function describeParts({ accounts }: AccountGroup, rights: AgentRights): string {
  const open = findOpen(rights, accounts);
  const shown = open.length > 0 ? open : findMain(accounts);
  const apps = shown.flatMap(({ source }) => (source === "calendar" ? [] : [PART_NAMES[source]]));
  const parts = [
    ...new Set(apps),
    ...nameCalendars(shown.filter(({ source }) => source === "calendar")),
  ];
  return capitalise(PART_LIST.format(parts));
}

function countAccounts(amount: number): string {
  return amount === 1 ? "1 account" : `${String(amount)} accounts`;
}

const SENDING_NOTES: Record<SendingKind, string> = {
  messages: "It can write to anyone. Settings says how long you can stop each message.",
  events: "It can add events and invite anyone. Settings says how long you can stop each one.",
  both: "It can write to and invite anyone. Settings says how long you can stop each one.",
};

/** Sums up what an agent can do now, and what that means for the person. */
export function summarizeReach(rights: AgentRights, groups: ReadonlyArray<AccountGroup>) {
  const count = (right: AgentLevel) => {
    const ids = new Set(rights[right]);
    return groups.filter(({ accounts }) =>
      accounts.some(({ id, enabled }) => enabled && ids.has(id)),
    ).length;
  };
  const [read, draft, write] = [count("read"), count("draft"), count("write")];
  if (read === 0) {
    const isPossible = groups.some(({ accounts }) => accounts.some(({ enabled }) => enabled));
    const next = isPossible
      ? "Give it an account below."
      : "Add or switch on an account in Settings first.";
    return { title: "Can see nothing now", detail: next };
  }
  const reads = `Reads ${countAccounts(read)}`;
  if (write > 0) {
    const writable = groups.flatMap(({ accounts }) => accounts.filter(({ enabled }) => enabled));
    const sendingIds = rights.write.filter((writeId) => writable.some(({ id }) => id === writeId));
    return {
      title: read === 1 ? `${reads} and sends from it` : `${reads} and sends from ${String(write)}`,
      detail: SENDING_NOTES[findSendingKind(sendingIds)],
    };
  }
  if (draft === 0) return { title: reads, detail: "It writes and sends nothing." };
  return {
    title: `${reads} and writes drafts`,
    detail: "Each draft waits for you, and only you can send it.",
  };
}

/**
 * What a new connection starts with: it reads every account that is switched on and not private,
 * without birthdays and holidays.
 */
export function startReading(accounts: ReadonlyArray<AccountSummary>): AgentRights {
  const usual = accounts.filter(
    (account) =>
      account.enabled &&
      !account.isPersonal &&
      !isPlaceholderAccount(account.id) &&
      !isSideCalendar(account),
  );
  return { read: usual.map(({ id }) => id), draft: [], write: [] };
}
