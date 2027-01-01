import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";

import { describeFailure } from "./notices.ts";

const UNLOCK_METHODS = {
  teams: "sources.unlockTeamsSession",
  slack: "sources.unlockSlackSession",
  whatsapp: "sources.unlockWhatsappSession",
} as const;
const GIVE_UP_AFTER_MS = 10 * 60_000;

/** How asking an app on this Mac for its sign-in went. */
export type ChatSignInOutcome =
  | { readonly kind: "signed_in"; readonly accountIds: ReadonlyArray<string> | undefined }
  /** The person first has to sign in there, or switch to the account. */
  | { readonly kind: "missing"; readonly hasOthers: boolean }
  | { readonly kind: "failed"; readonly reason: string };

/** Reads the sign-in of an app on this Mac, for one account or for all that are there. */
export async function requestChatSignIn(
  source: ChatSourceId,
  accountId: string | undefined,
): Promise<ChatSignInOutcome> {
  const failure = `${CHAT_SOURCE_NAMES[source]} could not be read`;
  try {
    const res = await callDaemonRpc<{
      readonly ok: boolean;
      readonly signedInAccountIds?: ReadonlyArray<string> | undefined;
      readonly isSignInMissing?: boolean | undefined;
      readonly error?: string | undefined;
    }>(UNLOCK_METHODS[source], { accountId });
    const accountIds = res.signedInAccountIds;
    const isElsewhere =
      accountId !== undefined && accountIds !== undefined && !accountIds.includes(accountId);
    if (res.isSignInMissing === true || (res.ok && isElsewhere && source !== "whatsapp")) {
      return { kind: "missing", hasOthers: accountIds !== undefined && accountIds.length > 0 };
    }
    if (!res.ok) return { kind: "failed", reason: res.error ?? failure };
    if (isElsewhere) return { kind: "failed", reason: "WhatsApp is signed in with another number" };
    return { kind: "signed_in", accountIds };
  } catch (err) {
    return { kind: "failed", reason: describeFailure(err, failure).text };
  }
}

/** Waits until the app is signed in to the account, for ten minutes at most. */
export async function waitForChatSignIn(
  source: ChatSourceId,
  accountId: string | undefined,
  isWanted: () => boolean,
): Promise<boolean> {
  const giveUpAtMs = performance.now() + GIVE_UP_AFTER_MS;
  while (isWanted() && performance.now() < giveUpAtMs) {
    const { isFound } = await callDaemonRpc<{ readonly isFound: boolean }>(
      "sources.waitForSignIn",
      { source, accountId },
    );
    if (isFound) return true;
  }
  return false;
}

/** Has the daemon stop looking for a sign-in. Where that fails it stops by itself in a minute. */
export function stopWaitingForChatSignIn(source: ChatSourceId): void {
  callDaemonRpc("sources.stopWaitingForSignIn", { source }).catch(() => undefined);
}

/** Opens the app. Returns why it did not open. */
export async function openChatApp(source: ChatSourceId): Promise<string | undefined> {
  try {
    await callDaemonRpc("sources.openChatApp", { source });
    return undefined;
  } catch (err) {
    return describeFailure(err, `${CHAT_SOURCE_NAMES[source]} did not open`).text;
  }
}
