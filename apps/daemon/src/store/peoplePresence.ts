// @effect-diagnostics globalDate:off
import type { DirectMessageView } from "@airdust/contracts";

import { toPersonKey } from "./personPictures.ts";

/** Whether the person on the other side of a one-to-one chat is there. */
export type PersonPresence = Exclude<DirectMessageView["presence"], "unknown">;

interface SeenPresence {
  readonly presence: PersonPresence;
  readonly atMs: number;
}

const FORGOTTEN_AFTER_MS = 4 * 60_000;

/** Lives in memory only. What someone was doing earlier is nobody's business. */
const seenByChat = new Map<string, SeenPresence>();
/** The same for people in a conversation, who need not have a one-to-one chat. */
const seenByMember = new Map<string, SeenPresence>();

function isTooOld(seen: SeenPresence | undefined): boolean {
  return seen !== undefined && Date.now() - seen.atMs >= FORGOTTEN_AFTER_MS;
}

function readFresh(seen: SeenPresence | undefined): PersonPresence | undefined {
  return isTooOld(seen) ? undefined : seen?.presence;
}

/** Forgets a state that is too old, and returns whether there was one. */
export function forgetOldPresence(containerId: string): boolean {
  return isTooOld(seenByChat.get(containerId)) && seenByChat.delete(containerId);
}

/** Reads how the person in a one-to-one chat was seen a moment ago, or nothing. */
export function readPersonPresence(containerId: string): PersonPresence | undefined {
  return readFresh(seenByChat.get(containerId));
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

function toMemberKey(accountId: string, personId: string): string {
  return `${accountId} ${toPersonKey(personId)}`;
}

/** Reads how someone in a conversation was seen a moment ago, or nothing. */
export function readMemberPresence(
  accountId: string,
  personId: string,
): PersonPresence | undefined {
  return readFresh(seenByMember.get(toMemberKey(accountId, personId)));
}

/** Reads how someone was seen last with its observation timestamp, or nothing when stale. */
export function readLatestPresenceObservation(
  person: { readonly accountId: string; readonly personId: string | undefined },
  dmId: string | undefined,
): SeenPresence | undefined {
  const asMember =
    person.personId === undefined
      ? undefined
      : seenByMember.get(toMemberKey(person.accountId, person.personId));
  const inChat = dmId === undefined ? undefined : seenByChat.get(dmId);
  const freshMember = isTooOld(asMember) ? undefined : asMember;
  const freshChat = isTooOld(inChat) ? undefined : inChat;
  if (freshChat === undefined) return freshMember;
  if (freshMember === undefined) return freshChat;
  return freshChat.atMs > freshMember.atMs ? freshChat : freshMember;
}

/** Reads how someone was seen last, in their one-to-one chat or in a conversation, or nothing. */
export function readLatestPresence(
  person: { readonly accountId: string; readonly personId: string },
  dmId: string | undefined,
): PersonPresence | undefined {
  return readLatestPresenceObservation(person, dmId)?.presence;
}

/** Remembers how someone in a conversation was seen just now. */
export function rememberMemberPresence(
  accountId: string,
  personId: string,
  presence: PersonPresence,
): void {
  seenByMember.set(toMemberKey(accountId, personId), { presence, atMs: Date.now() });
}
