import type { ChatSourceId } from "@airdust/contracts";

/** What ends each wait for a sign-in. Two windows can wait for the same app. */
const stopWaits = new Set<{ readonly source: ChatSourceId; readonly stop: () => void }>();

/** Remembers how to end a wait, and returns how to forget that again. */
export function rememberSignInWait(source: ChatSourceId, stop: () => void): () => void {
  const wait = { source, stop };
  stopWaits.add(wait);
  return () => void stopWaits.delete(wait);
}

export function isSignInAwaited(source: ChatSourceId): boolean {
  return [...stopWaits].some((wait) => wait.source === source);
}

/** Ends the waits for a sign-in of this app, when there are any. */
export function stopWaitingForSignIn(source: ChatSourceId): void {
  for (const wait of stopWaits) if (wait.source === source) wait.stop();
}

/** Ends every wait, so that none holds up a shutdown. */
export function stopAllSignInWaits(): void {
  for (const { stop } of stopWaits) stop();
}
