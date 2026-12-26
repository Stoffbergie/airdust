import type { InboxPlace, InboxTriageResult, MailMoveFolders } from "@airdust/contracts";

import type { ThreadPerson } from "../adapters/mail/mailFolders.ts";
import {
  findMoveFolder,
  findMoveFolderAt,
  GMAIL_REFUSAL,
  nameMoveFolder,
  readMoveFolders,
} from "../adapters/mail/moveFolders.ts";
import { setAbsentInboxItemState, setInboxItemState } from "../store/InboxMutations.ts";
import type { MailTargetFolder } from "../store/MailWritebackQueue.ts";
import { queryOwnMailAddresses } from "../store/ownMail.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, str } from "./rpcHelpers.ts";

interface MailThreadPlace {
  readonly accountId: string;
  readonly threadId: string;
}

/** Tells a Gmail account whose own folders are hidden from Mail, which looks like any other. */
const GMAIL_ADDRESS = /@(?:gmail|googlemail)\.com$/i;

/** Finds the conversation to move, unless Airdust may not change Apple Mail. */
function requireMovableThread(ctx: DaemonRpcContext, inboxId: string): MailThreadPlace {
  if (ctx.mode !== "live") throw new Error("Moving to a folder needs Apple Mail");
  if (!ctx.store.safety.allowMailChanges) {
    throw new Error("Airdust may not change Apple Mail. You can allow it in Settings");
  }
  const thread = sqlGet<MailThreadPlace & { readonly address: string }>(
    ctx.store.db,
    `SELECT i.account_id AS accountId, i.thread_id AS threadId, a.address FROM inbox_items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.id = ? AND i.kind = 'mail'`,
    inboxId,
  );
  if (thread === undefined) throw new Error("That mail is no longer in Airdust");
  if (GMAIL_ADDRESS.test(thread.address)) throw new Error(GMAIL_REFUSAL);
  return thread;
}

function queryOtherPeople(store: StoreDb, thread: MailThreadPlace): Array<ThreadPerson> {
  const own = queryOwnMailAddresses(store.db);
  return sqlAll<ThreadPerson>(
    store.db,
    `SELECT DISTINCT sender_name AS name, sender_email AS email FROM items
     WHERE thread_id = ? AND source = 'mail' AND sender_email <> ''`,
    thread.threadId,
  ).filter((person) => !own.has(person.email.toLowerCase()));
}

/** Lists where a conversation can go, or says why it cannot be moved. */
export function listMoveFolders(ctx: DaemonRpcContext, inboxId: string): MailMoveFolders {
  try {
    const thread = requireMovableThread(ctx, inboxId);
    return { folders: readMoveFolders(thread.accountId, queryOtherPeople(ctx.store, thread)) };
  } catch (err) {
    return { unavailable: err instanceof Error ? err.message : String(err), folders: [] };
  }
}

/** Reads which folder a conversation goes to: one of its own account, or a new one there. */
export function requireTargetFolder(
  ctx: DaemonRpcContext,
  p: Record<string, unknown>,
): MailTargetFolder {
  const { accountId } = requireMovableThread(ctx, str(p, "id"));
  const folderId = optStr(p, "folderId");
  if (folderId !== undefined) return findMoveFolder(accountId, folderId);
  return nameMoveFolder(accountId, str(p, "newFolderName"));
}

function queueFolderMove(
  ctx: DaemonRpcContext,
  id: string,
  chosen: NonNullable<InboxPlace["folder"]>,
): InboxTriageResult["mail"] {
  try {
    const folder = findMoveFolderAt(requireMovableThread(ctx, id).accountId, chosen);
    return folder && ctx.mailTriage?.record(id, { action: "folder", folder });
  } catch {
    return undefined;
  }
}

/**
 * Sends a conversation to its folder again after an undo. It goes back to the inbox when Apple Mail
 * may not or cannot move it any more, so that the undo always holds.
 */
export function resumeFolderMove(
  ctx: DaemonRpcContext,
  id: string,
  chosen: NonNullable<InboxPlace["folder"]>,
): void {
  const mail = queueFolderMove(ctx, id, chosen);
  if (mail !== undefined && mail !== "local") return;
  const place = { id, state: "open" } as const;
  if (setInboxItemState(ctx.store, place) === undefined) setAbsentInboxItemState(ctx.store, place);
}
