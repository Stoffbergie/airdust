// @effect-diagnostics globalDate:off
import { isReadMarkDueSoon } from "../adapters/chatOwedReads.ts";
import type { SyncHealth } from "../adapters/SyncHealth.ts";
import { hasMessageUnderway } from "../outbox/sendGrace.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { BetweenPasses } from "./BetweenPasses.ts";
import type { Connectivity } from "./Connectivity.ts";

/**
 * How much the regular passes matter now. With `check` they only find what was missed, as all news
 * is read as soon as there is any. With `rest` nobody looks.
 */
export type PassNeed = "every" | "check" | "rest";

/** What decides how much the regular passes matter. */
interface PassSituation {
  readonly store: StoreDb;
  readonly connectivity: Connectivity;
  readonly health: SyncHealth;
  readonly betweenPasses: BetweenPasses;
  readonly isWindowOpen: () => boolean;
  readonly canBeTold: boolean;
  readonly canReadMac: boolean;
  readonly isFirstSyncDone: boolean;
}

/** Every pass counts while something is under way, and when someone looks who hears nothing. */
export function readPassNeed(situation: PassSituation): PassNeed {
  const { store, connectivity, health, betweenPasses, canReadMac } = situation;
  const isUnderWay =
    (!situation.isFirstSyncDone && canReadMac) ||
    connectivity.view().state === "syncing" ||
    hasMessageUnderway(store, Date.now()) ||
    isReadMarkDueSoon(store);
  if (isUnderWay) return "every";
  if (!situation.isWindowOpen() && !situation.canBeTold) return "rest";
  const canReadAll =
    canReadMac && !connectivity.isOffline() && health.failingSources().length === 0;
  return canReadAll && betweenPasses.hearsAllNews() ? "check" : "every";
}
