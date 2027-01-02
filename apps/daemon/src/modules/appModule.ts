// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type {
  ChatBodyBlock,
  ChatSourceId,
  ConfiguredSourceId,
  OutOfOffice,
  SourceConfigMap,
  UnquotedWay,
} from "@airdust/contracts";

import type { LocalFixturePaths } from "../madeUpData/fixtureBuilder.ts";
import type { DaemonRpcContext } from "../server/DaemonRpcHandlers.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { MeetingCall } from "./calendar/store/meetingCalls.ts";
import type { ChatFileRequest } from "./chat/sync/chatDriver.ts";
import type { ChatProblemKind } from "./chat/sync/chatProblem.ts";
import type { ChatSourceJobs } from "./chat/sync/chatSourceSync.ts";
import type {
  ChatOutboxMessage,
  OutboxDeliveryOutcome,
  PacedOutboxRow,
} from "./outbox/outboxPolicy.ts";
import type { SendCheck } from "./outbox/sendPermission.ts";
import type { MessageText } from "./outbox/writtenContent.ts";
import type { PersonPicture } from "./people/store/personPictures.ts";
import type { OwnIdentity, StatusLine } from "./presence/store/ownPresenceState.ts";
import type { PersonPresence } from "./presence/store/peoplePresence.ts";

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
  /** Whether the sign-in of an account gets renewed by itself, so nobody has to do anything yet. */
  readonly isRenewalExpected?: ((accountId: string) => boolean) | undefined;
  /** Whether an account cannot be used only until its sign-in is renewed. */
  readonly isComing?: ((accountId: string) => boolean) | undefined;
  /**
   * Renews the sign-ins that are nearly over, has the chats read after that, and returns whether
   * there was something to renew.
   */
  readonly renew?:
    | ((
        store: StoreDb,
        isWanted: () => boolean,
        readChats: () => Promise<void>,
      ) => Promise<boolean>)
    | undefined;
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
  /** Reads the name an app has for an emoji, for one that gives them names. */
  readonly readKey?: ((key: string) => string) | undefined;
}

/** What the line of an app needs, over which it tells at once that something is new. */
export interface AppNewsOptions {
  readonly store: StoreDb;
  /** Whether someone looks or can be told. */
  readonly wantsNewsAtOnce: () => boolean;
  readonly refreshChat: (sources: ReadonlyArray<ChatSourceId>) => Promise<void>;
  readonly onChatChanged: () => void;
}

/**
 * Sends one message of the outbox, which only `outboxDispatcher.ts` may ask for. It calls
 * `takeTurn` of the message right before the request that others see, and asks `findRefusal`
 * whether it may still go out.
 */
export type Deliver<Row> = (
  store: StoreDb,
  row: Row,
  findRefusal: SendCheck,
) => Promise<OutboxDeliveryOutcome>;

/** How one app wants to be sent to. */
export interface AppOutbox {
  /** The least time between two messages of one account. */
  readonly gapMs: number;
  readonly deliver: Deliver<ChatOutboxMessage>;
}

/** What a look told: the call, that the chat went on too long since, or nothing at all. */
export type MeetingCallLook = MeetingCall | "further-back" | undefined;

/** The meetings with a call that an app holds. */
export interface AppMeetings {
  /** Looks in the chat of a meeting whether its call is on. */
  readonly lookAtCall: (store: StoreDb, chatLink: string) => Promise<MeetingCallLook>;
  /** Whether a meeting with other people can repeat. */
  readonly canRepeat: boolean;
  /** Sends a meeting, a change of one or an answer to one. */
  readonly deliver: Deliver<PacedOutboxRow>;
  /** Looks up once what became of every meeting that was sent without a clear answer. */
  readonly settleUncertain: (store: StoreDb) => Promise<void>;
  /** Makes what does the same time after time, and looks less often the longer one takes. */
  readonly makeUncertainCheck: () => { readonly run: (store: StoreDb) => Promise<void> };
}

/** The calls of an app that Airdust can be in itself, one at a time. */
export interface AppCalls {
  readonly canCall: (personId: string) => boolean;
  /** Starts the stream of a new call. It takes the place of the call that is going on. */
  readonly open: (
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    callId: string,
  ) => void;
  /** Leaves the call before Airdust stops, so nobody keeps seeing someone who is gone. */
  readonly stop: () => Promise<void>;
}

/** The files of messages that an app keeps on this Mac itself, so that reading one asks nobody. */
export interface AppFilesOnMac {
  readonly has: (url: string) => boolean;
  readonly fetch: (url: string, request: ChatFileRequest) => Promise<Response>;
}

/** Answers one request of the window. */
export type AppRpcHandler = (ctx: DaemonRpcContext, params: Record<string, unknown>) => unknown;

/** What a conversation is for, as its app wrote it down. */
export interface AppTopic {
  readonly accountId: string;
  readonly text: string;
  readonly findPersonName: (personKey: string) => string | undefined;
  /** Finds a chat of the same account by the id its app has for it. */
  readonly findChatName: (externalId: string) => string | undefined;
}

/** Reads what a conversation is for, in an app that does not write that as plain text. */
export type TopicReader = (topic: AppTopic) => ReadonlyArray<ChatBodyBlock>;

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
  readonly outbox: AppOutbox;
  /** Asks in one small request what is new, so it can be asked more often than each pass. */
  readonly lookForNews?: ((store: StoreDb, onChanged: () => void) => Promise<void>) | undefined;
  /** Hears at once when a conversation has news, and returns what ends that. */
  readonly hearNews?: ((options: AppNewsOptions) => () => void) | undefined;
  /** The databases on this Mac that the app writes to, for one that is read from those. */
  readonly listDatabases?: (() => ReadonlyArray<string>) | undefined;
  readonly ownPresence?: OwnPresenceApp | undefined;
  readonly meetings?: AppMeetings | undefined;
  readonly calls?: AppCalls | undefined;
  /** What the window can ask of the app alone, by the name of the request. */
  readonly rpcHandlers?: Readonly<Record<string, AppRpcHandler>> | undefined;
  /** Whether a text can go out from this Mac, for an app where that is not a matter of course. */
  readonly canSendTexts?: (() => boolean) | undefined;
  /** Whether an assistant can have its reply in a chat quote a message. Never when left out. */
  readonly canQuoteForAgent?: (() => boolean) | undefined;
  /** Whether the app can quote this message. It can quote any when left out. */
  readonly canQuoteMessage?: ((store: StoreDb, itemId: string) => boolean) | undefined;
  /** Why the app did not send something, in words for the person, by the code of the reason. */
  readonly unsentReasons?: Readonly<Record<string, string>> | undefined;
  /** Which of those reasons an answer can get around without its quote. */
  readonly quoteProblems?: Readonly<Record<string, UnquotedWay>> | undefined;
  /** Finds the chat with a phone number, or opens one, for an app that knows people by theirs. */
  readonly openChatWithNumber?:
    | ((store: StoreDb, accountId: string, digits: string) => Promise<string>)
    | undefined;
  /** What to call someone whose name is not known, when their key says more than itself. */
  readonly describeUnnamed?: ((personKey: string) => string | undefined) | undefined;
  /** Whether a picture or file is the app's own, for one where others can be linked as well. */
  readonly keepsFile?: ((url: string) => boolean) | undefined;
  readonly filesOnMac?: AppFilesOnMac | undefined;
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
