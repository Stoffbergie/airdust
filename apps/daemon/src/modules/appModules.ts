import type { ChatSourceId, UnquotedWay } from "@airdust/contracts";

import type { StoreDb } from "../store/StoreDb.ts";
import type {
  AppCalls,
  AppFiles,
  AppMeetings,
  AppRpcHandler,
  ChatAppModule,
  MacAppId,
  MacAppModule,
  TopicReader,
} from "./appModule.ts";
import type { CalendarApp } from "./calendarApp.ts";
import type { MailApp } from "./mailApp.ts";
import type { MailReader } from "./mailReading.ts";

const chatApps = new Map<string, ChatAppModule>();
const macApps = new Map<MacAppId, MacAppModule>();
let calendarApp: CalendarApp | undefined;
let mailApp: MailApp | undefined;
let mailReader: MailReader | undefined;
const topicReaders = new Map<string, TopicReader>();

/** Makes a chat app known to the daemon. Only `registerApps` calls this. */
export function registerChatApp(app: ChatAppModule): void {
  chatApps.set(app.id, app);
}

/** Lists every chat app, in the order they were registered. */
export function listChatApps(): ReadonlyArray<ChatAppModule> {
  return [...chatApps.values()];
}

export function getChatApp(source: ChatSourceId): ChatAppModule {
  const app = chatApps.get(source);
  if (app === undefined) throw new Error(`No app is registered for ${source}`);
  return app;
}

/** Finds the chat app that an account or chat belongs to. */
export function findChatAppOf(id: string): ChatAppModule | undefined {
  return chatApps.get(id.split(":", 1)[0] ?? "");
}

/** Makes an app on this Mac known to the daemon. Only `registerApps` calls this. */
export function registerMacApp(app: MacAppModule): void {
  macApps.set(app.id, app);
}

/** Lists every app on this Mac that is no chat app, in the order they were registered. */
export function listMacApps(): ReadonlyArray<MacAppModule> {
  return [...macApps.values()];
}

export function getMacApp(id: MacAppId): MacAppModule {
  const app = macApps.get(id);
  if (app === undefined) throw new Error(`No app is registered for ${id}`);
  return app;
}

/** Makes the calendar known to the daemon. Only `registerApps` calls this. */
export function registerCalendarApp(app: CalendarApp): void {
  calendarApp = app;
}

export function getCalendarApp(): CalendarApp {
  if (calendarApp === undefined) throw new Error("No app is registered for calendar");
  return calendarApp;
}

/** Makes Mail known to the daemon, as one of the apps on this Mac. Only `registerApps` calls this. */
export function registerMailApp(app: MailApp): void {
  registerMacApp(app);
  mailApp = app;
}

export function getMailApp(): MailApp {
  if (mailApp === undefined) throw new Error("No app is registered for mail");
  return mailApp;
}

/** Makes known how mail is read. Only `registerReaders` calls this. */
export function registerMailReader(reader: MailReader): void {
  mailReader = reader;
}

export function getMailReader(): MailReader {
  if (mailReader === undefined) throw new Error("No reader is registered for mail");
  return mailReader;
}

/** Makes known how an app writes what a chat is for. Only `registerReaders` calls this. */
export function registerTopicReader(source: ChatSourceId, reader: TopicReader): void {
  topicReaders.set(source, reader);
}

/** Finds how to read what the chats of an account are for, when that is not plain text. */
export function findTopicReader(accountId: string): TopicReader | undefined {
  return topicReaders.get(accountId.split(":", 1)[0] ?? "");
}

/** Finds which app answers a request of the window. */
export function findAppRpcHandler(method: string): AppRpcHandler | undefined {
  const apps = [...listMacApps(), ...listChatApps(), getCalendarApp()];
  const app = apps.find(({ rpcHandlers }) => rpcHandlers && Object.hasOwn(rpcHandlers, method));
  return app?.rpcHandlers?.[method];
}

/** Finds the app that meetings with a call are held in. */
export function findMeetings(): AppMeetings | undefined {
  return listChatApps().find(({ meetings }) => meetings !== undefined)?.meetings;
}

/** Finds the app whose calls can be taken in Airdust. */
export function findCalls(): AppCalls | undefined {
  return listChatApps().find(({ calls }) => calls !== undefined)?.calls;
}

/** Reads the name an app stores for an emoji, or nothing when no app gives them names. */
export function readReactionKey(key: string): string | undefined {
  const app = listChatApps().find(({ reactions }) => reactions.readKey !== undefined);
  return app?.reactions.readKey?.(key);
}

/** Says in words why an app did not send something, or nothing when none of them explains it. */
export function findUnsentReason(code: string): string | undefined {
  const app = listChatApps().find(({ unsentReasons }) => unsentReasons?.[code] !== undefined);
  return app?.unsentReasons?.[code];
}

/** Tells whether an answer that an app did not send can go without its quote. */
export function findUnquotedWay(code: string): UnquotedWay | undefined {
  const app = listChatApps().find(({ quoteProblems }) => quoteProblems?.[code] !== undefined);
  return app?.quoteProblems?.[code];
}

/** Whether the app of a chat can quote one of its messages, as far as that is known beforehand. */
export function canQuoteMessage(store: StoreDb, channelId: string, itemId: string): boolean {
  return findChatAppOf(channelId)?.canQuoteMessage?.(store, itemId) ?? true;
}

/** Finds the app that keeps the files sent to an address. */
export function findAppFilesAt(pathname: string): AppFiles | undefined {
  return listMacApps().find(({ files }) => files?.path === pathname)?.files;
}

/** Finds the app that has the file at an address. */
export function findAppFilesAbove(pathname: string): AppFiles | undefined {
  return listMacApps().find(({ files }) => files && pathname.startsWith(`${files.path}/`))?.files;
}
