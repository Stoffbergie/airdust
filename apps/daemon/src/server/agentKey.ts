import { hasAgentConnections } from "../store/AgentConnectionQueries.ts";
import { disconnectAllAgents } from "../store/AgentSourceMutations.ts";
import {
  askForMacKey,
  type KeychainLookupResult,
  loadMacKey,
  replaceMacKey,
} from "../store/connectionMac.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** Where the key that signs agent connections belongs. */
interface AgentKeyPlace {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
}

/** Gives the store its key, or the reason why agents stay paused. */
export function openAgentKey(place: AgentKeyPlace, lookup?: KeychainLookupResult): void {
  const { store, dataDir, mode } = place;
  const hasConnections = hasAgentConnections(store.db);
  store.setMacKey(loadMacKey({ dataDir, mode, hasConnections, lookup }));
}

/** Asks for the key once more. Its answer is out of date when another try was faster. */
async function reopenAgentKey(place: AgentKeyPlace): Promise<void> {
  const lookup = await askForMacKey(place.dataDir);
  if (place.store.macKeyProblem !== undefined) openAgentKey(place, lookup);
}

/** Reads the key once more after letting macOS ask for access, and fails while it is not there. */
export async function retryAgentKey(place: AgentKeyPlace): Promise<void> {
  if (place.store.macKeyProblem === undefined) return;
  await reopenAgentKey(place);
  place.store.requireMacSecret();
}

/**
 * Makes a new key and disconnects every agent, unless the old key can be read after all. Refuses
 * while the Keychain does not answer, because the old key may still be in it.
 */
export async function startAgentsOver(place: AgentKeyPlace): Promise<void> {
  await reopenAgentKey(place);
  const { store } = place;
  if (store.macKeyProblem === "unreadable") store.requireMacSecret();
  if (store.macKeyProblem === undefined) return;
  const freshKey = replaceMacKey(place.dataDir);
  disconnectAllAgents(store);
  store.setMacKey(freshKey);
}
