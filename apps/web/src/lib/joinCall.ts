import type { AccountSummary } from "@airdust/contracts";
import { isPlaceholderAccount, nameCallSignIn } from "@airdust/shared/accountKey";
import { findCallApp, unwrapLink } from "@airdust/shared/calendarLinks";

import { openDesktopCall } from "./desktopHost.ts";
import type { CalendarEventItem } from "./workspaceTypes.ts";

type Accounts = ReadonlyArray<AccountSummary>;

/** Lists the accounts a link names: the tenant of a Teams meeting, or the workspace of a huddle. */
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

/**
 * Lists whom a call can be joined as: whoever its event is for, and else whoever its link names.
 * More than one is left when neither tells them apart, which only the person can.
 */
export function listCallAccounts(
  link: string,
  accounts: Accounts,
  event: CalendarEventItem | undefined,
): Accounts {
  const app = findCallApp(link);
  const candidates = accounts.filter(
    (account) => account.source === app && account.enabled && !isPlaceholderAccount(account.id),
  );
  const ownAddresses = listOwnAddresses(event, accounts);
  const owners = candidates.filter(({ address }) => ownAddresses.has(address.toLowerCase()));
  const fitting = owners.length > 0 ? owners : candidates;
  const named = listNamedAccounts(link, fitting);
  const signIns = new Map<string, AccountSummary>();
  for (const account of named.length > 0 ? named : fitting) {
    const signIn = nameCallSignIn(account);
    if (!signIns.has(signIn)) signIns.set(signIn, account);
  }
  return [...signIns.values()];
}

/** Opens a call in the call window, signed in as this account. */
export function joinCall(link: string, account: AccountSummary | undefined): void {
  void openDesktopCall(link, account === undefined ? "" : nameCallSignIn(account));
}
