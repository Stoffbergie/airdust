// @effect-diagnostics globalDate:off
import type { DirectMessageView } from "@airdust/contracts";

/** Whether the person on the other side of a one-to-one chat is there. */
export type PersonPresence = Exclude<DirectMessageView["presence"], "unknown">;

const FORGOTTEN_AFTER_MS = 4 * 60_000;

/** Lives in memory only. What someone was doing earlier is nobody's business. */
const seenByChat = new Map<string, { readonly presence: PersonPresence; readonly atMs: number }>();

function isTooOld(containerId: string): boolean {
  const seen = seenByChat.get(containerId);
  return seen !== undefined && Date.now() - seen.atMs >= FORGOTTEN_AFTER_MS;
}

/** Forgets a state that is too old, and returns whether there was one. */
export function forgetOldPresence(containerId: string): boolean {
  return isTooOld(containerId) && seenByChat.delete(containerId);
}

/** Reads how the person in a one-to-one chat was seen a moment ago, or nothing. */
export function readPersonPresence(containerId: string): PersonPresence | undefined {
  return isTooOld(containerId) ? undefined : seenByChat.get(containerId)?.presence;
}

/** Everyone's state as text, which differs as soon as one of them does. */
export function describeAllPresence(): string {
  const chats = [...seenByChat.keys()];
  return chats.map((chat) => `${chat} ${readPersonPresence(chat) ?? ""}`).join("\n");
}

/** Remembers how the person in a one-to-one chat was seen just now. */
export function rememberPersonPresence(containerId: string, presence: PersonPresence): void {
  seenByChat.set(containerId, { presence, atMs: Date.now() });
}
