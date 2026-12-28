import type { AccountSummary } from "@airdust/contracts";
import { isPlaceholderAccount, nameCallSignIn } from "@airdust/shared/accountKey";
import { findCallApp, unwrapLink } from "@airdust/shared/calendarLinks";

import { openDesktopCall } from "./desktopHost.ts";

type Accounts = ReadonlyArray<AccountSummary>;

/** Finds the account a link names: the tenant of a Teams meeting, or the workspace of a huddle. */
function findNamedAccount(link: string, candidates: Accounts): AccountSummary | undefined {
  const words = unwrapLink(link).toLowerCase();
  return candidates.find(({ id }) => {
    const [, ...parts] = id.toLowerCase().split(":");
    return parts.some((part) => part.length > 0 && words.includes(part));
  });
}

/** Names the sign-in a meeting is joined with, the one of its calendar when there is a choice. */
function findCallSignIn(link: string, accounts: Accounts, calendarId: string | undefined): string {
  const app = findCallApp(link);
  const candidates = accounts.filter(
    (account) => account.source === app && account.enabled && !isPlaceholderAccount(account.id),
  );
  const calendar = accounts.find(({ id }) => id === calendarId);
  const account =
    candidates.find(({ address }) => address !== "" && address === calendar?.address) ??
    findNamedAccount(link, candidates) ??
    candidates[0];
  return account === undefined ? "" : nameCallSignIn(account);
}

/** Opens a meeting in the call window. `calendarId` is the account of its calendar. */
export function joinCall(link: string, accounts: Accounts, calendarId: string | undefined): void {
  void openDesktopCall(link, findCallSignIn(link, accounts, calendarId));
}
