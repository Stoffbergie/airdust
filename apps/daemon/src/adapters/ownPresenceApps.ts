import type { OutOfOffice, OwnPresenceAccount } from "@airdust/contracts";

import type { StatusLine } from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import { SLACK_OWN_PRESENCE } from "./slack/slackOwnPresence.ts";
import { TEAMS_OWN_PRESENCE } from "./teams/teamsOwnPresence.ts";

/** How one app shows its people whether the owner is there. */
export interface OwnPresenceApp {
  readonly isSignedIn: (accountId: string) => boolean;
  /** The app forgets this when it is not told again within some minutes. */
  readonly tellOnline: (accountId: string, deviceId: string) => Promise<void>;
  readonly tellGone: (accountId: string, deviceId: string) => Promise<void>;
  /** `before` is what the account was told last, or may have been. */
  readonly setStatus: (
    accountId: string,
    line: StatusLine | undefined,
    before: StatusLine | undefined,
  ) => Promise<void>;
  /** Plans the replies for a time away. An app without it says so in the status. */
  readonly setOutOfOffice?: (
    accountId: string,
    away: OutOfOffice | undefined,
    before: OutOfOffice | undefined,
  ) => Promise<void>;
  readonly readShown: (accountId: string) => Promise<PersonPresence | undefined>;
  /** Finds the mail address, which leads to the calendar, where the account does not have it. */
  readonly readAddress?: (accountId: string) => Promise<string>;
}

export const OWN_PRESENCE_APPS: Record<OwnPresenceAccount["source"], OwnPresenceApp> = {
  teams: TEAMS_OWN_PRESENCE,
  slack: SLACK_OWN_PRESENCE,
};
