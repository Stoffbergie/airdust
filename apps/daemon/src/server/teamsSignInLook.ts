// @effect-diagnostics globalTimers:off
import { areChatRequestsPaused } from "../adapters/chatReach.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { renewTeamsSignIns } from "../adapters/teams/teamsSignInRenewal.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";

interface TeamsSignInOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly connectivity: Connectivity;
  readonly refreshChat: () => Promise<void>;
  readonly runOutboxTick: () => Promise<void>;
}

/**
 * Renews the Teams sign-ins that end, and then reads and sends what waited for them. Looks beside
 * the passes, as those are rare while nobody looks. Returns what ends it.
 */
export function keepTeamsSignedIn(options: TeamsSignInOptions): () => void {
  const { store, connectivity, refreshChat, runOutboxTick } = options;
  let isStopped = false;
  const isWanted = () => !isStopped && !connectivity.view().isStayingOffline;
  const canAsk = () => !isStopped && !areChatRequestsPaused();
  const readChats = async () => {
    if (canAsk()) await refreshChat();
  };
  const look = async () => {
    const wasStarted = await renewTeamsSignIns(store, isWanted, readChats);
    if (wasStarted && canAsk()) await runOutboxTick();
  };
  const timer = setInterval(() => {
    void look().catch((err: unknown) => reportSyncError("teams-sign-in", err));
  }, options.intervalMs);
  timer.unref();
  return () => {
    isStopped = true;
    clearInterval(timer);
  };
}
