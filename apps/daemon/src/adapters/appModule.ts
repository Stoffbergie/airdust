// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type {
  ChatSourceId,
  ConfiguredSourceId,
  OutOfOffice,
  SourceConfigMap,
} from "@airdust/contracts";

import type { MessageText } from "../outbox/writtenContent.ts";
import type { DaemonRpcContext } from "../server/DaemonRpcHandlers.ts";
import type { OwnIdentity, StatusLine } from "../store/ownPresenceState.ts";
import type { PersonPresence } from "../store/peoplePresence.ts";
import type { PersonPicture } from "../store/personPictures.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatProblemKind } from "./chatProblem.ts";
import type { ChatSourceJobs } from "./chatSourceSync.ts";
import type { LocalFixturePaths } from "./devFixtures/fixtureBuilder.ts";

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
  /**
   * Finds what the app wrote since the sign-ins were read, without asking macOS for the Keychain.
   * An app without it is read anew each time.
   */
  readonly lookAgain?: (() => Promise<void>) | undefined;
  /** Whether the key that was read opens what the app stores now, also when nobody is signed in. */
  readonly doesKeyFit?: (() => boolean) | undefined;
  /** Tells the locked sign-ins the app stores apart from earlier ones, or is "" without any. */
  readonly readStoredSignInTag?: (() => string) | undefined;
  /** Whether a listed account can be used, and its service did not turn the sign-in down. */
  readonly canUse?: ((accountId: string) => boolean) | undefined;
  /** The folders the app writes its sign-ins to, for an app that can be waited for. */
  readonly listFolders?: (() => ReadonlyArray<string>) | undefined;
  readonly bundleId?: string | undefined;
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

/** Which emoji can be a reaction in an app. */
export interface AppReactions {
  readonly canUse: (emoji: string) => boolean;
  /** Writes an emoji the way messages show it, or nothing when it cannot be a reaction. */
  readonly toShown: (sign: string) => string | undefined;
  /** Whether an emoji a company made goes before a standard one with the same name. */
  readonly isOwnEmojiFirst?: boolean | undefined;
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
  /** Refuses a text that is too long for the app. */
  readonly requireLength?: ((text: MessageText) => void) | undefined;
  readonly reactions: AppReactions;
  /** Reads the picture of an emoji somebody made, for an app where that needs no sign-in. */
  readonly fetchPublicEmojiPicture?:
    | ((url: string, signal?: AbortSignal) => Promise<PersonPicture | undefined>)
    | undefined;
  /** Runs after old messages of a conversation were removed from Airdust. */
  readonly noteTrimmed?: ((store: StoreDb, containerId: string) => void) | undefined;
}

/** Answers one request of the window. */
export type AppRpcHandler = (ctx: DaemonRpcContext, params: Record<string, unknown>) => unknown;

/** Where the files of an app are looked up. */
export interface AppFileSource {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
}

/** The files of an app that the window shows or adds. The caller checks who is asking. */
export interface AppFiles {
  /** The address new files are sent to. Those that are there are below it. */
  readonly path: string;
  readonly serve: (source: AppFileSource, parsedUrl: URL, res: NodeHttp.ServerResponse) => void;
  readonly receive: (
    dataDir: string,
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    parsedUrl: URL,
  ) => Promise<void>;
}

/** A folder or list as it is stored. Older ones have no key. */
export interface AppFolder {
  readonly name: string;
  readonly key?: string | undefined;
}

/** The folders or lists of an app, each of which can be switched off. */
export interface AppFolders {
  readonly isIncluded: (folder: AppFolder, configs: SourceConfigMap, isFixture: boolean) => boolean;
  /** Hides what is stored of those that are off. Says whether something changed. */
  readonly applySettings: (store: StoreDb, configs: SourceConfigMap, isFixture: boolean) => boolean;
}

/** The apps on this Mac that are no chat app. */
export type MacAppId = Exclude<ConfiguredSourceId, ChatSourceId>;

/** One time that the apps on this Mac are read in turn. */
export interface SyncPass {
  readonly nowMs: number;
  /** Whether mail is read again that did not change, because of how the daemon was started. */
  readonly reingestMail: boolean;
  /** Told when Apple Mail was there and has been read. */
  readonly onMailRead: () => void;
  readonly shouldStop: () => boolean;
  /** Called now and then by an app that has stored a part, as the first time can take long. */
  readonly onSoFar: () => void;
}

/** Everything the rest of the daemon may ask of an app on this Mac that is no chat app. */
export interface MacAppModule {
  readonly id: MacAppId;
  /** The databases the app writes to when something changes in it. */
  readonly listDatabases: () => ReadonlyArray<string>;
  /**
   * Reads the app again when it wrote something, or when what is stored changed. Answers with false
   * when the app was not there to read.
   */
  readonly syncChanged: (store: StoreDb, pass: SyncPass) => void | Promise<void | boolean>;
  /** Whether the other apps are read first, because this one can take long. */
  readonly isReadLast?: boolean | undefined;
  readonly syncSamples: (store: StoreDb, samples: LocalFixturePaths, nowMs: number) => void;
  /** Clears up what was deleted long ago. Runs once at each start. */
  readonly clearUp?: ((store: StoreDb, dataDir: string) => void) | undefined;
  /** What the window can ask of the app, by the name of the request. */
  readonly rpcHandlers: Readonly<Record<string, AppRpcHandler>>;
  readonly files?: AppFiles | undefined;
  readonly folders?: AppFolders | undefined;
  /** Gets ready to write to the app, and answers with how to stop. Only for real accounts. */
  readonly startWriting?: ((store: StoreDb, onChanged: () => void) => () => void) | undefined;
  /** Brings an inbox row of the app in line with what is stored. Leaves every other row alone. */
  readonly refreshInboxRow?: ((store: StoreDb, inboxId: string) => void) | undefined;
}
