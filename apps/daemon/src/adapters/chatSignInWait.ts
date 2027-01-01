// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeFS from "node:fs";

import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";
import { KnownFailure } from "@airdust/shared/knownFailure";

import type { StoreDb } from "../store/StoreDb.ts";
import { getChatApp } from "./appModules.ts";
import { keepSignInsFor, listUsableAccountIds } from "./chatSyncCoordinator.ts";
import { readProgram } from "./macApp.ts";
import { rememberSignInWait, stopWaitingForSignIn } from "./runningSignInWaits.ts";

/** The window asks again after this, so that nothing is watched for a window that is gone. */
const WAIT_MS = 60_000;
/** Covers the moment until the window asks again, or turns on the account that was found. */
const KEEP_AFTER_WAIT_MS = 10_000;
/** Slack writes all the time while it is used, and each look reads what it wrote. */
const LOOK_PAUSE_MS = 1500;
const OPEN_TIMEOUT_MS = 10_000;

function watchFolders(
  folders: ReadonlyArray<string>,
  onChange: () => void,
): ReadonlyArray<NodeFS.FSWatcher> {
  return folders.flatMap((folder) => {
    try {
      const watcher = NodeFS.watch(folder, { persistent: false }, onChange);
      watcher.on("error", () => watcher.close());
      return [watcher];
    } catch {
      return [];
    }
  });
}

/**
 * Waits until the app on this Mac is signed in to an account, or to any when none is named. It only
 * looks after the app wrote to its files. Resolves to false when that did not happen in a minute.
 */
export async function waitForSignIn(
  store: StoreDb,
  source: ChatSourceId,
  accountId: string | undefined,
): Promise<boolean> {
  stopWaitingForSignIn(source);
  const app = getChatApp(source);
  keepSignInsFor(source, WAIT_MS + KEEP_AFTER_WAIT_MS);
  const isFound = await new Promise<boolean>((resolve) => {
    let lookTimer: NodeJS.Timeout | undefined;
    const look = async () => {
      await app.signIn.lookAgain?.();
      const usableIds = listUsableAccountIds(store, app);
      const isThere =
        accountId === undefined ? usableIds.length > 0 : usableIds.includes(accountId);
      if (isThere) finish(true);
    };
    const lookSoon = () => {
      lookTimer ??= setTimeout(() => {
        lookTimer = undefined;
        void look().catch(() => undefined);
      }, LOOK_PAUSE_MS).unref();
    };
    const watchers = watchFolders(app.signIn.listFolders?.() ?? [], lookSoon);
    const endTimer = setTimeout(() => finish(false), WAIT_MS).unref();
    const finish = (isThere: boolean) => {
      clearTimeout(lookTimer);
      clearTimeout(endTimer);
      for (const watcher of watchers) watcher.close();
      forgetWait();
      resolve(isThere);
    };
    const forgetWait = rememberSignInWait(source, () => finish(false));
    lookSoon();
  });
  keepSignInsFor(source, KEEP_AFTER_WAIT_MS);
  return isFound;
}

/** Brings the app to the front, which only a click asks for. */
export async function openChatApp(source: ChatSourceId): Promise<void> {
  const { bundleId } = getChatApp(source).signIn;
  const answer =
    bundleId === undefined
      ? undefined
      : await readProgram("/usr/bin/open", ["-b", bundleId], OPEN_TIMEOUT_MS);
  if (answer === undefined) {
    throw new KnownFailure(`${CHAT_SOURCE_NAMES[source]} did not open. Open it yourself`);
  }
}
