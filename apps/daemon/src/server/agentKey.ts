import { hasAgentConnections } from "../store/AgentConnectionQueries.ts";
import { loadMacKey } from "../store/connectionMac.ts";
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
