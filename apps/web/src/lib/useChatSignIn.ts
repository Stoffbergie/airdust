import { useState } from "react";

import { setSourceOn } from "./sourceSettings.ts";
import type { useAirdustWorkspace } from "./useAirdustWorkspace.ts";

const sourceCancelGen = new Map<string, number>();
const accountCancelGen = new Map<string, number>();
const activeSignInTargets = new Map<"teams" | "slack", string>();

/** Cancels any in-flight sign-in for a chat source when the user turns that source off. */
export function cancelChatSignInSource(source: "teams" | "slack"): void {
  sourceCancelGen.set(source, (sourceCancelGen.get(source) ?? 0) + 1);
  activeSignInTargets.delete(source);
}

async function enableSignedInChatAccounts(options: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly source: "teams" | "slack";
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
 * Starts reading Teams or Slack with the sign-in of its app on this Mac, for one account or for
 * every account when none is read. macOS may ask for the sign-in, so this can take a while.
 */
export function useChatSignIn(
  ws: ReturnType<typeof useAirdustWorkspace>,
  source: "teams" | "slack",
) {
  const [signingInTarget, setSigningInTarget] = useState<string | null>(
    () => activeSignInTargets.get(source) ?? null,
  );
  const unlock = source === "teams" ? ws.unlockTeamsSession : ws.unlockSlackSession;
  const signIn = (accountId?: string) => {
    const key = accountId ?? "";
    const startGen = sourceCancelGen.get(source) ?? 0;
    const startAccountGens = new Map(accountCancelGen);
    let signedInIds: ReadonlyArray<string> | undefined;
    const isCancelled = (id: string) =>
      (sourceCancelGen.get(source) ?? 0) !== startGen ||
      (id !== "" && (accountCancelGen.get(id) ?? 0) !== (startAccountGens.get(id) ?? 0));
    activeSignInTargets.set(source, key);
    setSigningInTarget(key);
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
        if (activeSignInTargets.get(source) === key) activeSignInTargets.delete(source);
        setSigningInTarget((current) => (current === key ? null : current));
      });
  };
  const cancelSignIn = (accountId: string) => {
    accountCancelGen.set(accountId, (accountCancelGen.get(accountId) ?? 0) + 1);
    if (activeSignInTargets.get(source) === accountId) {
      activeSignInTargets.delete(source);
      setSigningInTarget(null);
    }
  };
  return {
    isSigningIn: signingInTarget !== null,
    signingInTarget,
    signIn,
    cancelSignIn,
  };
}
