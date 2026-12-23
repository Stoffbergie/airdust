import { hasAgentConnections } from "../store/AgentConnectionQueries.ts";
import { askForMacKeyAccess, loadMacKey } from "../store/connectionMac.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** Where the key that signs agent connections belongs. */
interface AgentKeyPlace {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
}

/** Gives the store its key, or the reason why agents stay paused. */
export function openAgentKey({ store, dataDir, mode }: AgentKeyPlace): void {
  store.setMacKey(loadMacKey({ dataDir, mode, hasConnections: hasAgentConnections(store.db) }));
}

/** Reads the key once more after letting macOS ask for access, and fails while it is not there. */
export async function retryAgentKey(place: AgentKeyPlace): Promise<void> {
  if (place.store.macKeyProblem === undefined) return;
  await askForMacKeyAccess(place.dataDir);
  openAgentKey(place);
  place.store.requireMacSecret();
}
