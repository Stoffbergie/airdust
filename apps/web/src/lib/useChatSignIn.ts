import { useSyncExternalStore } from "react";

import type { ChatSourceId } from "@airdust/contracts";

import { setSourceOn } from "./sourceSettings.ts";
import type { useAirdustWorkspace } from "./useAirdustWorkspace.ts";

interface ActiveSignInAttempt {
  readonly key: string;
}

const sourceCancelGen = new Map<string, number>();
const accountCancelGen = new Map<string, number>();
const activeSignInTargets = new Map<ChatSourceId, ActiveSignInAttempt>();
const signInListeners = new Set<() => void>();

function notifySignInListeners(): void {
  for (const listener of signInListeners) listener();
}

function subscribeSignIn(listener: () => void): () => void {
  signInListeners.add(listener);
  return () => signInListeners.delete(listener);
}

function readSignInTarget(source: ChatSourceId): string | null {
  return activeSignInTargets.get(source)?.key ?? null;
}

/** Cancels any in-flight sign-in for a chat source when the user turns that source off. */
export function cancelChatSignInSource(source: ChatSourceId): void {
  sourceCancelGen.set(source, (sourceCancelGen.get(source) ?? 0) + 1);
  if (activeSignInTargets.delete(source)) notifySignInListeners();
}

async function enableSignedInChatAccounts(options: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly source: ChatSourceId;
  readonly accountId: string | undefined;
  readonly signedInIds: ReadonlyArray<string> | undefined;
  readonly isCancelled: (id: string) => boolean;
}): Promise<void> {
  const { ws, source, accountId, signedInIds, isCancelled } = options;
  if (isCancelled(accountId ?? "")) return;
  if (accountId !== undefined) {
    await ws.updateAccount({ accountId, enabled: true });
    return;
  }
  if (signedInIds !== undefined) {
    const signedInSet = new Set(signedInIds);
    const hasSignedInOn = ws.accounts.some(
      (account) => account.enabled && signedInSet.has(account.id),
    );
    if (hasSignedInOn) return;
    const config = ws.sourceConfigs?.[source];
    const rememberedOff = (config?.offAccountIds ?? []).filter((id) => signedInSet.has(id));
    const lastId = config?.lastOnAccountId;
    let picked = signedInIds;
    if (rememberedOff.length > 0) picked = rememberedOff;
    else if (lastId !== undefined && signedInSet.has(lastId)) picked = [lastId];
    const toEnable = picked.filter((id) => !isCancelled("") && !isCancelled(id));
    await Promise.all(toEnable.map((id) => ws.updateAccount({ accountId: id, enabled: true })));
    return;
  }
  const isRead = ws.accounts.some((account) => account.source === source && account.enabled);
  if (!isRead) await setSourceOn(source, true);
}

/**
 * Starts reading a chat app with the sign-in of its app on this Mac, for one account or for every
 * account when none is read. macOS may ask for the sign-in, so this can take a while.
 */
export function useChatSignIn(ws: ReturnType<typeof useAirdustWorkspace>, source: ChatSourceId) {
  const signingInTarget = useSyncExternalStore(
    subscribeSignIn,
    () => readSignInTarget(source),
    () => null,
  );
  const unlock = {
    teams: ws.unlockTeamsSession,
    slack: ws.unlockSlackSession,
    whatsapp: ws.unlockWhatsappSession,
  }[source];
  const signIn = (accountId?: string) => {
    if (activeSignInTargets.has(source)) return;
    const key = accountId ?? "";
    const attempt: ActiveSignInAttempt = { key };
    const startGen = sourceCancelGen.get(source) ?? 0;
    const startAccountGens = new Map(accountCancelGen);
    let signedInIds: ReadonlyArray<string> | undefined;
    const isCancelled = (id: string) =>
      (sourceCancelGen.get(source) ?? 0) !== startGen ||
      (id !== "" && (accountCancelGen.get(id) ?? 0) !== (startAccountGens.get(id) ?? 0));
    activeSignInTargets.set(source, attempt);
    notifySignInListeners();
    void unlock({
      accountId,
      onSignedIn: (ids) => {
        signedInIds = ids;
      },
    })
      .then((ok) =>
        ok && !isCancelled(key)
          ? enableSignedInChatAccounts({ ws, source, accountId, signedInIds, isCancelled })
          : undefined,
      )
      .finally(() => {
        if (activeSignInTargets.get(source) === attempt) {
          activeSignInTargets.delete(source);
          notifySignInListeners();
        }
      });
  };
  const cancelSignIn = (accountId: string) => {
    accountCancelGen.set(accountId, (accountCancelGen.get(accountId) ?? 0) + 1);
    if (activeSignInTargets.get(source)?.key === accountId) {
      activeSignInTargets.delete(source);
      notifySignInListeners();
    }
  };
  return {
    isSigningIn: signingInTarget !== null,
    signingInTarget,
    signIn,
    cancelSignIn,
  };
}

/** The sign-in of every chat app, for a screen that shows them all. */
export function useChatSignIns(ws: ReturnType<typeof useAirdustWorkspace>) {
  return {
    teams: useChatSignIn(ws, "teams"),
    slack: useChatSignIn(ws, "slack"),
    whatsapp: useChatSignIn(ws, "whatsapp"),
  };
}

/** Which chat apps are being signed in to. */
export function readSigningIn(
  signIns: ReturnType<typeof useChatSignIns>,
): Readonly<Record<ChatSourceId, boolean>> {
  const { teams, slack, whatsapp } = signIns;
  return {
    teams: teams.isSigningIn,
    slack: slack.isSigningIn,
    whatsapp: whatsapp.isSigningIn,
  };
}
