import type { OutOfOffice, OwnPresenceAccount } from "@airdust/contracts";

import type { OwnIdentity, StatusLine } from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import { SLACK_OWN_PRESENCE } from "./slack/slackOwnPresence.ts";
import { TEAMS_OWN_PRESENCE } from "./teams/teamsOwnPresence.ts";

/** How one app shows its people whether the owner is there. */
export interface OwnPresenceApp {
  readonly isSignedIn: (accountId: string) => boolean;
  /** The app forgets this when it is not told again within some minutes. */
  readonly tellOnline: (accountId: string, deviceId: string) => Promise<void>;
  readonly tellGone?: (accountId: string, deviceId: string) => Promise<void>;
  /** Ends an open connection, which needs no network. */
  readonly hangUp?: (accountId: string) => void;
  /**
   * `toldLines` is what the account was told last, or may have been. Resolves to whether the line
   * is what others see now.
   */
  readonly setStatus: (
    accountId: string,
    line: StatusLine | undefined,
    toldLines: ReadonlyArray<StatusLine>,
  ) => Promise<boolean>;
  /** Plans the replies for a time away. An app without it says so in the status. */
  readonly setOutOfOffice?: (
    accountId: string,
    away: OutOfOffice | undefined,
    before: ReadonlyArray<OutOfOffice>,
  ) => Promise<void>;
  readonly readShown: (accountId: string) => Promise<PersonPresence | undefined>;
  readonly readIdentity: (accountId: string) => Promise<OwnIdentity>;
}

export const OWN_PRESENCE_APPS: Record<OwnPresenceAccount["source"], OwnPresenceApp> = {
  teams: TEAMS_OWN_PRESENCE,
  slack: SLACK_OWN_PRESENCE,
};
