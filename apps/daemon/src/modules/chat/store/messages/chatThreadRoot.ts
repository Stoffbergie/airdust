import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";

interface ItemOwner {
  readonly external_id: string;
  readonly source: string;
  readonly container_id: string | null;
  readonly account_id: string;
}

/**
 * Finds the provider's id of the message a thread hangs under. Goes by a stored reply when that
 * message itself was never downloaded. Finds nothing for a thread of another channel or account.
 */
export function findChatThreadRoot(
  store: StoreDb,
  thread: { readonly channelId: string; readonly accountId: string; readonly parentId: string },
): string | undefined {
  const { channelId, accountId, parentId } = thread;
  const columns = "external_id, source, container_id, account_id";
  const root = sqlGet<ItemOwner>(store.db, `SELECT ${columns} FROM items WHERE id = ?`, parentId);
  const known =
    root ??
    sqlGet<ItemOwner>(
      store.db,
      `SELECT ${columns} FROM items WHERE parent_item_id = ? LIMIT 1`,
      parentId,
    );
  if (known === undefined) return undefined;
  if (known.container_id !== channelId || known.account_id !== accountId) return undefined;
  if (root !== undefined) return root.external_id;
  const idPrefix = `${known.source}-msg:${channelId}:`;
  return parentId.startsWith(idPrefix) ? parentId.slice(idPrefix.length) : undefined;
}
