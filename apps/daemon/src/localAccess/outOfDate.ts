// @effect-diagnostics globalDate:off
import type { AdapterFreshness } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import type { GrantableAccount } from "../store/AgentConnectionQueries.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";

/** While nobody looks, chats are read every five minutes, so by then one look was missed. */
const CURRENT_FOR_MS = 10 * 60_000;
const CHAT_OPERATIONS = new Set([
  "catchUp",
  "person",
  "inbox.list",
  "search",
  "chats.list",
  "read",
]);
const KINDS_WITHOUT_CHATS = new Set(["mail", "event", "note", "reminder"]);

const REASONS: Partial<Record<AdapterFreshness, string>> = {
  reconnect_required: "it has to be signed in again",
  permission_required: "Airdust is not allowed to read it",
  degraded: "it refuses what Airdust asks",
  stale: "reading it does not work now",
};

function describeChatAccount(scoped: ScopedDb, account: GrantableAccount): string | undefined {
  const { atMs, lastReadAt, freshness } = scoped.readState(account);
  const reason = REASONS[freshness];
  const isCurrent = atMs !== undefined && atMs > Date.now() - CURRENT_FOR_MS;
  if (isCurrent && reason === undefined) return undefined;
  const when =
    lastReadAt === undefined
      ? "not read since Airdust started"
      : `last read ${lastReadAt.slice(0, 16)}`;
  return `${account.name} (${when}${reason === undefined ? "" : `, ${reason}`})`;
}

/**
 * Says which chat accounts could not be read just now, so that nothing found there is not taken for
 * nothing being there. Only names accounts that the connection may read and the answer is about.
 */
export function describeOutOfDateChats(
  scoped: ScopedDb,
  operation: string,
  { kind, account }: Record<string, unknown>,
): string | undefined {
  if (!CHAT_OPERATIONS.has(operation) || KINDS_WITHOUT_CHATS.has(String(kind))) return undefined;
  const outOfDate = scoped.accounts
    .filter(({ id, source }) => isChatSource(source) && (account ?? id) === id)
    .flatMap((chat) => describeChatAccount(scoped, chat) ?? []);
  if (outOfDate.length === 0) return undefined;
  return `New messages can be missing from ${outOfDate.join(", ")}.`;
}
