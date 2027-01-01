// @effect-diagnostics globalDate:off
import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { rememberMentionGroups } from "../store/people/knownMentionGroups.ts";
import type { ChatDriver } from "../sync/chatDriver.ts";

const READ_AGAIN_AFTER_MS = 60 * 60_000;
const TRY_AGAIN_AFTER_MS = 15 * 60_000;

/** Until when the groups of a workspace are not asked for again, for each account. */
const freshUntilMs = new Map<string, number>();

/** Lists the workspaces an account has channels in, which is more than one in an organisation. */
function listWorkspaces(store: StoreDb, accountId: string): ReadonlyArray<string | undefined> {
  const workspaces = sqlAll<{ readonly workspaceTeamId: string }>(
    store.db,
    `SELECT DISTINCT meta_json ->> '$.workspaceTeamId' AS workspaceTeamId FROM containers
     WHERE account_id = ? AND kind = 'channel' AND is_included = 1
       AND workspaceTeamId IS NOT NULL`,
    accountId,
  ).map(({ workspaceTeamId }) => workspaceTeamId);
  return workspaces.length > 0 ? workspaces : [undefined];
}

/**
 * Reads now and then which groups a message can name. What is known stays when that fails, which
 * says nothing about the chats of the account.
 */
export async function ensureMentionGroups(
  store: StoreDb,
  driver: ChatDriver,
  isStillOn: () => boolean,
): Promise<void> {
  const { accountId, fetchMentionGroups } = driver;
  if (fetchMentionGroups === undefined) return;
  for (const workspaceTeamId of listWorkspaces(store, accountId)) {
    const key = `${accountId}:${workspaceTeamId ?? ""}`;
    if (!isStillOn()) return;
    if (Date.now() < (freshUntilMs.get(key) ?? 0)) continue;
    freshUntilMs.set(key, Date.now() + TRY_AGAIN_AFTER_MS);
    const groups = await fetchMentionGroups(workspaceTeamId).catch(() => undefined);
    if (groups === undefined || !isStillOn()) continue;
    rememberMentionGroups(accountId, workspaceTeamId, groups);
    freshUntilMs.set(key, Date.now() + READ_AGAIN_AFTER_MS);
  }
}
