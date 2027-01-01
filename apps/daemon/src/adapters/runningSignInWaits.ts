import type { ChatSourceId } from "@airdust/contracts";

/** What ends the wait for a sign-in of each app. */
const stopWaits = new Map<ChatSourceId, () => void>();

/** Remembers how to end a wait, and returns how to forget that again. */
export function rememberSignInWait(source: ChatSourceId, stop: () => void): () => void {
  stopWaits.set(source, stop);
  return () => {
    if (stopWaits.get(source) === stop) stopWaits.delete(source);
  };
}

export function isSignInAwaited(source: ChatSourceId): boolean {
  return stopWaits.has(source);
}

/** Ends the wait for a sign-in of this app, when there is one. */
export function stopWaitingForSignIn(source: ChatSourceId): void {
  stopWaits.get(source)?.();
}

/** Ends every wait, so that none holds up a shutdown. */
export function stopAllSignInWaits(): void {
  for (const stop of stopWaits.values()) stop();
}
