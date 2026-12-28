import { areChatRequestsPaused } from "../adapters/chatReach.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { renewTeamsSignIns } from "../adapters/teams/teamsSignInRenewal.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";

interface TeamsSignInLookOptions {
  readonly store: StoreDb;
  readonly connectivity: Connectivity;
  readonly isStopped: () => boolean;
  readonly refreshChat: () => Promise<void>;
  readonly runOutboxTick: () => Promise<void>;
}

/** Renews the Teams sign-ins that end, and then reads and sends what waited for them. */
export async function keepTeamsSignedIn(options: TeamsSignInLookOptions): Promise<void> {
  const { store, connectivity, isStopped, refreshChat, runOutboxTick } = options;
  const isWanted = () => !isStopped() && !connectivity.view().isStayingOffline;
  try {
    if (isStopped() || !(await renewTeamsSignIns(store, isWanted))) return;
    if (isStopped() || areChatRequestsPaused()) return;
    await refreshChat();
    await runOutboxTick();
  } catch (err) {
    reportSyncError("teams-sign-in", err);
  }
}
