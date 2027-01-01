// @effect-diagnostics globalDate:off
import { isReadMarkDueSoon } from "../modules/chat/reading/chatOwedReads.ts";
import { hasUnreachableChatAccount } from "../modules/chat/sync/chatAccountHealth.ts";
import { hasMessageUnderway } from "../modules/outbox/sendTimes.ts";
import { hasItemsToReindex } from "../modules/search/SearchReindex.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { BetweenPasses } from "./BetweenPasses.ts";
import type { Connectivity } from "./Connectivity.ts";
import type { SyncHealth } from "./SyncHealth.ts";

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

/** Whether something waits for the next pass, or may work again by then. */
function isUnderWay(situation: PassSituation): boolean {
  const { store, connectivity, canReadMac, isFirstSyncDone } = situation;
  return (
    (canReadMac && (!isFirstSyncDone || hasItemsToReindex(store))) ||
    connectivity.view().state === "syncing" ||
    hasMessageUnderway(store, Date.now()) ||
    (!connectivity.isOffline() && (isReadMarkDueSoon(store) || hasUnreachableChatAccount(store)))
  );
}

/** Every pass counts while something is under way, and when someone looks who hears nothing. */
export function readPassNeed(situation: PassSituation): PassNeed {
  const { connectivity, health, betweenPasses, canReadMac } = situation;
  if (isUnderWay(situation)) return "every";
  if (!situation.isWindowOpen() && !situation.canBeTold) return "rest";
  const canReadAll = canReadMac && !connectivity.isOffline() && !health.hasFailure();
  return canReadAll && betweenPasses.hearsAllNews() ? "check" : "every";
}
