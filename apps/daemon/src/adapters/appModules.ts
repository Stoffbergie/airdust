import type { ChatSourceId } from "@airdust/contracts";

import type {
  AppFiles,
  AppRpcHandler,
  ChatAppModule,
  MacAppId,
  MacAppModule,
} from "./appModule.ts";
import type { MailReader } from "./mailReading.ts";

const chatApps = new Map<string, ChatAppModule>();
const macApps = new Map<MacAppId, MacAppModule>();
let mailReader: MailReader | undefined;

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

/** Makes known how mail is read. Only `registerReaders` calls this. */
export function registerMailReader(reader: MailReader): void {
  mailReader = reader;
}

export function getMailReader(): MailReader {
  if (mailReader === undefined) throw new Error("No reader is registered for mail");
  return mailReader;
}

/** Finds which app answers a request of the window. */
export function findAppRpcHandler(method: string): AppRpcHandler | undefined {
  return listMacApps().find(({ rpcHandlers }) => Object.hasOwn(rpcHandlers, method))?.rpcHandlers[
    method
  ];
}

/** Finds the app that keeps the files sent to an address. */
export function findAppFilesAt(pathname: string): AppFiles | undefined {
  return listMacApps().find(({ files }) => files?.path === pathname)?.files;
}

/** Finds the app that has the file at an address. */
export function findAppFilesAbove(pathname: string): AppFiles | undefined {
  return listMacApps().find(({ files }) => files && pathname.startsWith(`${files.path}/`))?.files;
}
