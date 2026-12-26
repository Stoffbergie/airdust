// @effect-diagnostics globalDate:off
import { findOwnEmoji, saveOwnEmoji, saveOwnEmojiPicture } from "../store/ownEmoji.ts";
import type { PersonPicture } from "../store/personPictures.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { readRetryAfterMs } from "./chatProblem.ts";
import { areChatRequestsPaused, isChatAccountPaused } from "./chatReach.ts";
import { fetchSlackEmojiPicture } from "./slack/slackEmoji.ts";

const READ_AGAIN_AFTER_MS = 15_000;

/** Until when the emoji of an account are not asked for again. */
const freshUntilMs = new Map<string, number>();
const pendingRefreshes = new Map<string, Promise<void>>();

/** Reads which emoji a workspace has now. What is stored stays when that fails. */
export async function refreshOwnEmoji(
  store: StoreDb,
  { accountId, fetchOwnEmoji }: ChatDriver,
): Promise<void> {
  if (fetchOwnEmoji === undefined || areChatRequestsPaused() || isChatAccountPaused(accountId)) {
    return;
  }
  const inFlight = pendingRefreshes.get(accountId);
  if (inFlight !== undefined) {
    await inFlight;
    return;
  }
  if (Date.now() < (freshUntilMs.get(accountId) ?? 0)) return;
  freshUntilMs.set(accountId, Date.now() + READ_AGAIN_AFTER_MS);
  const run = (async () => {
    try {
      saveOwnEmoji(store, accountId, await fetchOwnEmoji());
    } catch (err) {
      freshUntilMs.set(accountId, Date.now() + readRetryAfterMs(err));
    } finally {
      pendingRefreshes.delete(accountId);
    }
  })();
  pendingRefreshes.set(accountId, run);
  await run;
}

/** Finds the picture of an emoji, which is read the first time it is shown. */
export async function readOwnEmojiPicture(
  store: StoreDb,
  accountId: string,
  name: string,
  signal?: AbortSignal,
): Promise<PersonPicture | undefined> {
  const emoji = findOwnEmoji(store.db, accountId, name);
  if (emoji === undefined) return undefined;
  const { pictureUrl, contentType, bytes } = emoji;
  if (contentType !== null && bytes !== null) return { contentType, bytes };
  if (areChatRequestsPaused() || isChatAccountPaused(accountId)) return undefined;
  const picture = await fetchSlackEmojiPicture(pictureUrl, signal).catch(() => undefined);
  if (picture !== undefined) saveOwnEmojiPicture(store.db, { accountId, pictureUrl }, picture);
  return picture;
}
