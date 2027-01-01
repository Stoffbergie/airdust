import type { ChatSourceId } from "@airdust/contracts";

import type { ChatAppModule } from "./appModule.ts";

const chatApps = new Map<string, ChatAppModule>();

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
