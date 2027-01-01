import {
  CHAT_SOURCE_NAMES,
  CHAT_SOURCES,
  isChatSource,
} from "@airdust/shared/accounts/chatSources";

import type { AccountSummary, ConfiguredSourceId } from "../../workspace/workspaceTypes.ts";
import { describeSignInWait } from "../accounts/connect/chatSignInWords.ts";
import type { useChatSignIns } from "../accounts/connect/useChatSignIn.ts";
import type { FirstRunTileData } from "./firstRunSources.ts";
import type { FirstRunReconnectTarget } from "./firstRunSync.ts";

export interface FirstRunWait {
  readonly help: string;
  readonly openLabel: string;
  readonly onOpenApp: () => void;
  readonly onCancel: () => void;
}

/** Finds the account the person was asked to sign in to, in the app itself. */
export function findWait(
  signIns: ReturnType<typeof useChatSignIns>,
  accounts: ReadonlyArray<AccountSummary>,
): FirstRunWait | undefined {
  for (const source of CHAT_SOURCES) {
    const { waitingFor, openApp, stopWaiting } = signIns[source];
    if (waitingFor === null) continue;
    const name = accounts.find(({ id }) => id === waitingFor.key)?.label;
    return {
      help: describeSignInWait(source, name, waitingFor.hasOthers),
      openLabel: `Open ${CHAT_SOURCE_NAMES[source]}`,
      onOpenApp: openApp,
      onCancel: stopWaiting,
    };
  }
  return undefined;
}

/** Says why the last sign-in to the account that is offered now did not work. */
export function findFailure(
  signIns: ReturnType<typeof useChatSignIns>,
  target: FirstRunReconnectTarget | undefined,
): string | undefined {
  if (target === undefined || !isChatSource(target.sourceId)) return undefined;
  return signIns[target.sourceId].findFailure(target.accountId ?? "");
}

/** What the screen with the apps says about one that is being added, or could not be. */
export function describeAddedApp(
  signIns: ReturnType<typeof useChatSignIns>,
  tiles: ReadonlyArray<FirstRunTileData>,
): string | undefined {
  const awaited = CHAT_SOURCES.filter((id) => signIns[id].waitingFor !== null);
  const waits = awaited.map((id) => describeSignInWait(id, undefined, false));
  const failures = tiles.flatMap(({ id, isSignedOut }) =>
    isSignedOut && isChatSource(id) ? (signIns[id].findFailure("") ?? []) : [],
  );
  const notes = [...failures, ...waits];
  return notes.length > 0 ? notes.join(" ") : undefined;
}

/** What opens an app the person has to sign in to, while that is so. */
export function findOpenApp(
  signIns: ReturnType<typeof useChatSignIns>,
  id: ConfiguredSourceId,
): (() => void) | undefined {
  if (!isChatSource(id) || signIns[id].waitingFor === null) return undefined;
  return signIns[id].openApp;
}
