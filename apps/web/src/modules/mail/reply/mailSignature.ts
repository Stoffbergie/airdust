// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

const LOOKUP_RETRY_DELAY_MS = 1000;

/** The signature Apple Mail has for an account, as it is shown before sending. */
export interface SignatureView {
  readonly html: string;
}

/** It is undefined until it is known, and null when the account has none. */
export type LookedUpSignature = SignatureView | "failed" | null | undefined;

interface FoundSignature {
  readonly accountId: string;
  readonly signature: LookedUpSignature;
}

/** Looks up a signature now and whenever the window gets the focus, until told to stop. */
function followSignature(
  accountId: string,
  onResult: (signature: SignatureView | "failed" | null) => void,
): () => void {
  let active = true;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const load = async () => {
    clearTimeout(retryTimer);
    try {
      const signature = await callDaemonRpc<SignatureView | null>("mail.getSignature", {
        accountId,
      });
      if (active) onResult(signature);
    } catch {
      clearTimeout(retryTimer);
      if (!active) return;
      onResult("failed");
      retryTimer = setTimeout(startLoad, LOOKUP_RETRY_DELAY_MS);
    }
  };
  const startLoad = () => void load();
  startLoad();
  window.addEventListener("focus", startLoad);
  return () => {
    active = false;
    clearTimeout(retryTimer);
    window.removeEventListener("focus", startLoad);
  };
}

/** Keeps what is already shown for the account when it could not be looked up again. */
function replaceFound(shown: FoundSignature | undefined, found: FoundSignature): FoundSignature {
  const isAlreadyShown = shown?.accountId === found.accountId;
  return found.signature === "failed" && isAlreadyShown ? shown : found;
}

/**
 * The signature of an account, looked up again when the user comes back to the window, as they may
 * have changed it in Mail. A lookup that fails is tried again.
 */
export function useMailSignature(accountId: string | undefined): LookedUpSignature {
  const [found, setFound] = useState<FoundSignature>();
  useEffect(() => {
    if (accountId === undefined) return;
    return followSignature(accountId, (signature) =>
      setFound((shown) => replaceFound(shown, { accountId, signature })),
    );
  }, [accountId]);
  if (accountId === undefined) return null;
  return found?.accountId === accountId ? found.signature : undefined;
}

/** Whether it is known what a mail goes with, which it is when the signature is left out. */
export function isSignatureKnown(
  signature: LookedUpSignature,
  withSignature: boolean | undefined,
): boolean {
  const isLookedUp = signature !== undefined && signature !== "failed";
  return isLookedUp || withSignature === false;
}

/** What to tell the daemon: whether to add the signature that is shown, if there is one. */
export function chooseSignature(
  signature: LookedUpSignature,
  withSignature: boolean | undefined,
): boolean | undefined {
  if (withSignature === false) return false;
  return signature ? true : undefined;
}
