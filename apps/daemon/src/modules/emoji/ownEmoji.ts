// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../store/StoreDb.ts";
import { findChatAppOf } from "../appModules.ts";
import type { ChatDriver } from "../chat/sync/chatDriver.ts";
import { readRetryAfterMs } from "../chat/sync/chatProblem.ts";
import { isChatAccountPaused } from "../chat/sync/chatReach.ts";
import type { PersonPicture } from "../people/store/personPictures.ts";
import { findOwnEmoji, saveOwnEmoji, saveOwnEmojiPicture } from "./store/storedOwnEmoji.ts";

const READ_AGAIN_AFTER_MS = 15_000;
const SYNC_EMOJI_TTL_MS = 30 * 60_000;

/** Until when the emoji of an account are not asked for again. */
const freshUntilMs = new Map<string, number>();
const syncedUntilMs = new Map<string, number>();
const pendingRefreshes = new Map<string, Promise<boolean>>();

/** Reads which emoji a workspace has now. What is stored stays when that fails. */
export async function refreshOwnEmoji(
  store: StoreDb,
  { accountId, fetchOwnEmoji }: ChatDriver,
): Promise<boolean> {
  if (fetchOwnEmoji === undefined || isChatAccountPaused(accountId)) {
    return false;
  }
  const inFlight = pendingRefreshes.get(accountId);
  if (inFlight !== undefined) return inFlight;
  if (Date.now() < (freshUntilMs.get(accountId) ?? 0)) return false;
  freshUntilMs.set(accountId, Date.now() + READ_AGAIN_AFTER_MS);
  const run = (async () => {
    try {
      const changed = saveOwnEmoji(store, accountId, await fetchOwnEmoji());
      syncedUntilMs.set(accountId, Date.now() + SYNC_EMOJI_TTL_MS);
      return changed;
    } catch (err) {
      const retryUntil = Date.now() + readRetryAfterMs(err);
      freshUntilMs.set(accountId, retryUntil);
      syncedUntilMs.set(accountId, retryUntil);
      return false;
    } finally {
      pendingRefreshes.delete(accountId);
    }
  })();
  pendingRefreshes.set(accountId, run);
  return run;
}

/** Populates custom workspace emoji during background chat sync on a relaxed interval. */
export async function ensureOwnEmoji(store: StoreDb, driver: ChatDriver): Promise<boolean> {
  if (driver.fetchOwnEmoji === undefined) return false;
  if (Date.now() < (syncedUntilMs.get(driver.accountId) ?? 0)) return false;
  return refreshOwnEmoji(store, driver);
}

/**
 * Finds the picture of an emoji, which is read the first time it is shown. An account that is
 * signed out has no driver, and can still show those that anyone can read.
 */
export async function readOwnEmojiPicture(
  store: StoreDb,
  { accountId, name }: { readonly accountId: string; readonly name: string },
  driver: ChatDriver | undefined,
  signal?: AbortSignal,
): Promise<PersonPicture | undefined> {
  const emoji = findOwnEmoji(store.db, accountId, name);
  if (emoji === undefined) return undefined;
  const { pictureUrl, contentType, bytes } = emoji;
  if (contentType !== null && bytes !== null) return { contentType, bytes };
  if (isChatAccountPaused(accountId)) return undefined;
  const fetchPicture =
    driver?.fetchOwnEmojiPicture ?? findChatAppOf(accountId)?.fetchPublicEmojiPicture;
  if (fetchPicture === undefined) return undefined;
  const picture = await fetchPicture(pictureUrl, signal).catch(() => undefined);
  if (picture !== undefined) saveOwnEmojiPicture(store.db, { accountId, pictureUrl }, picture);
  return picture;
}
