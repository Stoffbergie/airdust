// @effect-diagnostics globalTimers:off
import type { ChatAppModule } from "../adapters/appModule.ts";
import { listChatApps } from "../adapters/appModules.ts";
import { areChatRequestsPaused } from "../adapters/chatReach.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";

interface SignInOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly connectivity: Connectivity;
  readonly refreshChat: () => Promise<void>;
  readonly runOutboxTick: () => Promise<void>;
}

/**
 * Renews the sign-ins of an app that end, and then reads and sends what waited for them. Looks
 * beside the passes, as those are rare while nobody looks. Returns what ends it.
 */
function keepSignedIn({ id, signIn }: ChatAppModule, options: SignInOptions): () => void {
  const { renew } = signIn;
  if (renew === undefined) return () => undefined;
  const { store, connectivity, refreshChat, runOutboxTick } = options;
  let isStopped = false;
  const isWanted = () => !isStopped && !connectivity.view().isStayingOffline;
  const canAsk = () => !isStopped && !areChatRequestsPaused();
  const readChats = async () => {
    if (canAsk()) await refreshChat();
  };
  const look = async () => {
    const wasStarted = await renew(store, isWanted, readChats);
    if (wasStarted && canAsk()) await runOutboxTick();
  };
  const timer = setInterval(() => {
    void look().catch((err: unknown) => reportSyncError(`${id}-sign-in`, err));
  }, options.intervalMs);
  timer.unref();
  return () => {
    isStopped = true;
    clearInterval(timer);
  };
}

/** Does so for every app that can renew its sign-ins by itself. Returns what ends it. */
export function keepAppsSignedIn(options: SignInOptions): () => void {
  const stops = listChatApps().map((app) => keepSignedIn(app, options));
  return () => {
    for (const stop of stops) stop();
  };
}
