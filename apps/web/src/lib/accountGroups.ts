import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type { AccountSummary } from "./workspaceTypes.ts";

type Accounts = ReadonlyArray<AccountSummary>;

/** An account the way a person knows it, with the apps on this Mac that use it. */
export interface AccountGroup {
  readonly key: string;
  readonly name: string;
  /** Its address, unless the name says the same. */
  readonly address: string | undefined;
  readonly accounts: Accounts;
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const ICLOUD = "iCloud";

const APP_NAMES: Record<AccountSummary["source"], string> = {
  mail: "Mail",
  teams: "Chats",
  slack: "Chats",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  whatsapp: "WhatsApp",
  safari: "Safari",
};

const APP_ORDER = Object.keys(APP_NAMES);

/** What a person calls the part of an account that one app shows. */
export function nameApp(account: AccountSummary): string {
  return APP_NAMES[account.source];
}

/** A calendar account has the id of a calendar for its address, and its name in its label. */
function readAddress(account: AccountSummary): string | undefined {
  const text = (account.source === "calendar" ? account.label : account.address).trim();
  return EMAIL_RE.test(text) ? text.toLowerCase() : undefined;
}

const SIDE_CALENDARS = "Birthdays and holidays";
const SIDE_CALENDAR_RE = /\b(birthdays?|holidays?)\b/i;

/** Whether this is a calendar that macOS or a provider fills in, such as birthdays or holidays. */
export function isSideCalendar({ source, displayName, readOnly }: AccountSummary): boolean {
  return source === "calendar" && readOnly === true && SIDE_CALENDAR_RE.test(displayName);
}

function isICloud({ source, label, address }: AccountSummary): boolean {
  if (source === "calendar") return label === ICLOUD;
  return (source === "notes" || source === "reminders") && address.startsWith(ICLOUD);
}

function readSubtitle(account: AccountSummary, isSingleCalendar: boolean): string | undefined {
  const email = readAddress(account);
  if (email !== undefined) return email;
  if (isSingleCalendar) return account.label.trim() || undefined;
  return account.source === "slack" ? account.address : undefined;
}

function toGroup(key: string, accounts: Accounts): AccountGroup {
  const ordered = accounts.toSorted(
    (a, b) => APP_ORDER.indexOf(a.source) - APP_ORDER.indexOf(b.source),
  );
  const [first] = ordered;
  if (key === ICLOUD || first === undefined) {
    return { key, name: ICLOUD, address: undefined, accounts: ordered };
  }
  const isSingleCalendar = ordered.length === 1 && first.source === "calendar";
  const name = isSingleCalendar
    ? first.displayName.trim() || first.label
    : first.label.trim() || first.displayName;
  const address = readSubtitle(first, isSingleCalendar);
  const isSame = address?.toLowerCase() === name.toLowerCase();
  return { key, name, address: isSame ? undefined : address, accounts: ordered };
}

/** Mail accounts first and what only this Mac's own apps use last, work before personal in each. */
function rankGroup({ accounts: [first] }: AccountGroup): number {
  if (first === undefined) return APP_ORDER.length * 2;
  return APP_ORDER.indexOf(first.source) * 2 + Number(first.isPersonal);
}

/**
 * Puts the apps of one account together: the ones with the same address, and what iCloud keeps. An
 * account of which neither is known stands by itself, because a guess could give away more than the
 * person meant.
 */
export function groupAccounts(accounts: Accounts): ReadonlyArray<AccountGroup> {
  const real = accounts.filter(({ id }) => !isPlaceholderAccount(id));
  const byKey = Map.groupBy(real, (account) =>
    isICloud(account) ? ICLOUD : (readAddress(account) ?? account.id),
  );
  const groups = [...byKey].map(([key, inGroup]) => toGroup(key, inGroup));
  return groups.toSorted((a, b) => rankGroup(a) - rankGroup(b));
}

/** Puts what holds nothing but birthdays and holidays together, after the others. */
export function joinSideCalendars(
  groups: ReadonlyArray<AccountGroup>,
): ReadonlyArray<AccountGroup> {
  const isSide = ({ accounts }: AccountGroup) => accounts.every(isSideCalendar);
  const accounts = groups.filter(isSide).flatMap((group) => group.accounts);
  if (accounts.length === 0) return groups;
  const joined = { key: SIDE_CALENDARS, name: SIDE_CALENDARS, address: undefined, accounts };
  return [...groups.filter((group) => !isSide(group)), joined];
}
