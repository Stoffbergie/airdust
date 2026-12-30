// @effect-diagnostics globalDate:off
import { rememberMentionGroups } from "../store/mentionGroups.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { noteChatProblem } from "./chatReach.ts";

const READ_AGAIN_AFTER_MS = 60 * 60_000;
const TRY_AGAIN_AFTER_MS = 5 * 60_000;

/** Until when the groups of an account are not asked for again. */
const freshUntilMs = new Map<string, number>();

/** Lists the workspaces an account has channels in, which is more than one in an organisation. */
function listWorkspaces(store: StoreDb, accountId: string): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT DISTINCT meta_json ->> '$.workspaceTeamId' AS id FROM containers
     WHERE account_id = ? AND kind = 'channel' AND is_included = 1 AND id IS NOT NULL`,
    accountId,
  ).map(({ id }) => id);
}

/** Reads now and then which groups a message can name. What is known stays when that fails. */
export async function ensureMentionGroups(store: StoreDb, driver: ChatDriver): Promise<void> {
  const { accountId, fetchMentionGroups } = driver;
  if (fetchMentionGroups === undefined) return;
  if (Date.now() < (freshUntilMs.get(accountId) ?? 0)) return;
  freshUntilMs.set(accountId, Date.now() + READ_AGAIN_AFTER_MS);
  try {
    rememberMentionGroups(accountId, await fetchMentionGroups(listWorkspaces(store, accountId)));
  } catch (err) {
    noteChatProblem(accountId, err);
    freshUntilMs.set(accountId, Date.now() + TRY_AGAIN_AFTER_MS);
  }
}
