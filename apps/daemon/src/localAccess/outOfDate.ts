// @effect-diagnostics globalDate:off
import type { AdapterFreshness } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import type { GrantableAccount } from "../store/AgentConnectionQueries.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";

/** While nobody looks, chats are read every five minutes, so by then one look was missed. */
const CURRENT_FOR_MS = 10 * 60_000;
const CHAT_OPERATIONS = new Set([
  "look",
  "catchUp",
  "person",
  "inbox.list",
  "search",
  "chats.list",
]);
const KINDS_WITHOUT_CHATS = new Set(["mail", "event", "note", "reminder"]);

const REASONS: Partial<Record<AdapterFreshness, string>> = {
  reconnect_required: "it has to be signed in again",
  permission_required: "Airdust is not allowed to read it",
  degraded: "it refuses what Airdust asks",
  stale: "reading it does not work now",
};

function isCurrent(atMs: number | undefined): boolean {
  return atMs !== undefined && atMs > Date.now() - CURRENT_FOR_MS;
}

function describeChatAccount(scoped: ScopedDb, account: GrantableAccount): string | undefined {
  const { atMs, partlyAtMs, lastReadAt, freshness } = scoped.readState(account);
  const reason = REASONS[freshness];
  if (reason === undefined && isCurrent(atMs)) return undefined;
  if (reason === undefined && isCurrent(partlyAtMs)) {
    return `${account.name} (read just now, but it does not tell everything that is new)`;
  }
  const when =
    lastReadAt === undefined
      ? "not read since Airdust started"
      : `last read ${lastReadAt.slice(0, 16)}`;
  return `${account.name} (${when}${reason === undefined ? "" : `, ${reason}`})`;
}

/** Says which of these accounts are chat accounts that could not be read just now. */
export function describeOutOfDate(
  scoped: ScopedDb,
  accountIds: ReadonlyArray<string>,
): string | undefined {
  const outOfDate = scoped.accounts
    .filter(({ id, source }) => isChatSource(source) && accountIds.includes(id))
    .flatMap((chat) => describeChatAccount(scoped, chat) ?? []);
  if (outOfDate.length === 0) return undefined;
  return `New messages can be missing from ${outOfDate.join(", ")}.`;
}

/**
 * Says which chat accounts a list or search may lack messages of, so that nothing found there is
 * not taken for nothing being there. Only names accounts that the connection may read.
 */
export function describeOutOfDateChats(
  scoped: ScopedDb,
  operation: string,
  { kind, account }: Record<string, unknown>,
): string | undefined {
  if (!CHAT_OPERATIONS.has(operation) || KINDS_WITHOUT_CHATS.has(String(kind))) return undefined;
  const accountIds = scoped.accounts.map(({ id }) => id);
  return describeOutOfDate(
    scoped,
    accountIds.filter((id) => (account ?? id) === id),
  );
}
