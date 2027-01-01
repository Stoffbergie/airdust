import type { AccountSummary } from "@airdust/contracts";
import { isPlaceholderAccount, nameCallSignIn } from "@airdust/shared/accounts/accountKey";
import {
  findCallApp,
  findTeamsMeetingLink,
  unwrapLink,
} from "@airdust/shared/calendar/calendarLinks";

import { openDesktopCall, openInCallApp } from "../../window/desktopHost.ts";
import type { CalendarEventItem } from "../../workspace/workspaceTypes.ts";
import type { CallDeviceChoice } from "./connection/CallConnection.ts";
import { startCall } from "./liveCall.ts";
import { closeCallLobby, type LobbyCall } from "./lobby/callLobby.ts";

type Accounts = ReadonlyArray<AccountSummary>;

/**
 * Lists the accounts a link names: the workspace of a huddle, or the tenant of a Teams meeting.
 * That tenant is of who planned it, so it does not tell which account was invited.
 */
function listNamedAccounts(link: string, candidates: Accounts): Accounts {
  const words = unwrapLink(link).toLowerCase();
  return candidates.filter(({ id }) => {
    const [, ...parts] = id.toLowerCase().split(":");
    return parts.some((part) => part.length > 0 && words.includes(part));
  });
}

/** The addresses an event says are the person's own. That of a calendar is only sometimes one. */
function listOwnAddresses(event: CalendarEventItem | undefined, accounts: Accounts): Set<string> {
  const calendar = accounts.find(({ id }) => id === event?.accountId);
  const own = event?.attendees.filter(({ role }) => role === "You") ?? [];
  const addresses = [calendar?.address ?? "", ...own.map(({ email }) => email)];
  return new Set(addresses.filter((address) => address !== "").map((text) => text.toLowerCase()));
}

/** Keeps one account for each sign-in, as the window for calls only knows sign-ins. */
function mergeSignIns(accounts: Accounts): Accounts {
  const signIns = new Map<string, AccountSummary>();
  for (const account of accounts) {
    const signIn = nameCallSignIn(account);
    if (!signIns.has(signIn)) signIns.set(signIn, account);
  }
  return [...signIns.values()];
}

/** Whom a call can be joined as, and which of them is certainly meant. */
export interface CallAccounts {
  readonly choices: Accounts;
  /** Nothing when it is not certain, which only the person can say. */
  readonly meant: AccountSummary | undefined;
}

/** Keeps the accounts both name, or all of them when they do not name the same one. */
function combineNamed(owners: Accounts, named: Accounts): Accounts {
  const isNamed = new Set(named);
  const inBoth = owners.filter((account) => isNamed.has(account));
  return inBoth.length > 0 ? inBoth : [...owners, ...named];
}

/**
 * Finds whom a call is joined as: whoever its event is for and its link names. An account is never
 * guessed, as people of one company would see the name and address of another. Airdust itself joins
 * with one account in one company, also when two have the same address. The Teams app picks the
 * account itself, so there is nothing to choose for a meeting that only opens there.
 */
export function findCallAccounts(
  link: string,
  accounts: Accounts,
  event: CalendarEventItem | undefined,
): CallAccounts {
  const app = findCallApp(link);
  const ownLink = findTeamsMeetingLink(event ?? { joinUrl: link });
  if (app === "teams" && ownLink === undefined) return { choices: [], meant: undefined };
  const candidates = accounts.filter(
    (account) => account.source === app && account.enabled && !isPlaceholderAccount(account.id),
  );
  const ownAddresses = listOwnAddresses(event, accounts);
  const owners = candidates.filter(({ address }) => ownAddresses.has(address.toLowerCase()));
  const isUntold = app === "teams" && owners.length === 0;
  const told = combineNamed(owners, listNamedAccounts(ownLink ?? link, candidates));
  const fitting = told.length > 0 ? told : candidates;
  const merge = ownLink === undefined ? mergeSignIns : (same: Accounts) => same;
  const [first, ...others] = merge(isUntold ? candidates : fitting);
  return {
    choices: merge([...new Set([...fitting, ...candidates])]),
    meant: others.length === 0 ? first : undefined,
  };
}

/** A meeting that is about to be joined. */
interface MeetingToJoin {
  readonly lobby: LobbyCall;
  readonly link: string | undefined;
  readonly event: CalendarEventItem | undefined;
  readonly account: AccountSummary | undefined;
}

/** Finds how Airdust itself joins a meeting, which takes a Teams account and where the meeting is. */
function findOwnCall({ lobby, link = lobby.joinUrl, event, account }: MeetingToJoin) {
  const joinUrl = findTeamsMeetingLink(event ?? { joinUrl: link });
  if (account?.source !== "teams" || joinUrl === undefined) return undefined;
  return { accountId: account.id, joinUrl };
}

/** Whether a meeting can only be joined in the Teams app. */
export function needsTeamsApp(meeting: MeetingToJoin): boolean {
  return findCallApp(meeting.link) === "teams" && findOwnCall(meeting) === undefined;
}

/** Joins a Teams meeting in Airdust or else in its app, and any other call in a window or browser. */
export function joinCall(meeting: MeetingToJoin, devices: CallDeviceChoice): void {
  const { lobby, link, account } = meeting;
  if (link === undefined) return;
  const ownCall = findOwnCall(meeting);
  if (ownCall !== undefined) {
    void startCall(lobby, { ...ownCall, ...devices });
    return;
  }
  closeCallLobby();
  if (needsTeamsApp(meeting)) {
    openInCallApp(link);
    return;
  }
  void openDesktopCall(link, account === undefined ? "" : nameCallSignIn(account));
}
