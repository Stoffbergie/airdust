import type { ChatSourceId, OutOfOffice } from "@airdust/contracts";

import type { OwnIdentity, StatusLine } from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatProblemKind } from "./chatProblem.ts";
import type { ChatSourceJobs } from "./chatSourceSync.ts";

/** How reading the sign-ins of an app went. */
export interface AppUnlockResult {
  readonly ok: boolean;
  readonly problem?: ChatProblemKind | undefined;
  readonly error?: string | undefined;
}

/** An app that is on this Mac, offered before any of its accounts is connected. */
export interface AppOnThisMac {
  readonly accountId: string;
  readonly displayName: string;
  readonly address: string;
  readonly isPersonal: boolean;
}

/** How the sign-ins of an app are read from this Mac and forgotten again. */
export interface AppSignIn {
  readonly unlock: () => Promise<AppUnlockResult>;
  readonly isUnlocked: () => boolean;
  readonly lock: () => void;
  readonly findOnThisMac: () => AppOnThisMac | undefined;
  /** The account id of an offer that goes away once the app is not found anymore. */
  readonly withdrawnOfferId?: string | undefined;
}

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

/**
 * Everything the rest of the daemon may ask of one chat app. An optional part that is missing is
 * something the app cannot do. Account and chat ids of an app start with its `id`.
 */
export interface ChatAppModule {
  readonly id: ChatSourceId;
  readonly signIn: AppSignIn;
  /** Lists the signed-in accounts and how to read each. */
  readonly listJobs: (store: StoreDb) => ChatSourceJobs;
  readonly sync: (store: StoreDb, onChanged?: () => void) => Promise<void>;
  /** Asks in one small request what is new, so it can be asked more often than each pass. */
  readonly lookForNews?: ((store: StoreDb, onChanged: () => void) => Promise<void>) | undefined;
  readonly ownPresence?: OwnPresenceApp | undefined;
}
