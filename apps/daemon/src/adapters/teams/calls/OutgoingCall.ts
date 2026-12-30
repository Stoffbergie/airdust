// @effect-diagnostics globalTimers:off
import type { CallPersonView } from "@airdust/contracts";

import { asRecord } from "../../jsonValue.ts";
import type { Meeting } from "./meeting.ts";

/** Teams itself stops ringing well before this. */
const RING_LIMIT_MS = 90_000;
const PERSON_RE = /^8:orgid:/i;
/** What Teams tells when someone who was asked into a call does not come. */
export const NOT_COMING = "addParticipantFailure";
export const ENDINGS = new Set(["end", "conversationEnd", NOT_COMING]);

/** Someone to call, by their Teams id. */
export interface Callee {
  readonly id: string;
  readonly displayName: string;
}

/** Whether Airdust itself can call someone: anybody with a work or school account. */
export function canCallPerson(personId: string): boolean {
  return PERSON_RE.test(personId);
}

/** Finds the numbers Teams gives as the reason, wherever in its message they are. */
function findReason(message: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(message)) return message.map(findReason).find((found) => found !== undefined);
  const record = asRecord(message);
  if (typeof record["code"] === "number") return record;
  return Object.values(record)
    .filter((value) => typeof value === "object")
    .map(findReason)
    .find((found) => found !== undefined);
}

/** Says why nobody took the call. */
function describeEnding(message: Record<string, unknown>): string {
  const { code, subCode } = findReason(message) ?? {};
  const isAny = (...known: ReadonlyArray<number>) =>
    known.some((number) => number === code || number === subCode);
  if (isAny(603, 10_603)) return "Declined";
  if (isAny(408, 10_408, 10_486)) return "No answer";
  if (isAny(486)) return "Busy in another call";
  if (isAny(480)) return "Not available right now";
  return "The call did not go through";
}

/** Calling one person: from the ringing until they are in the call, and until they leave it. */
export class OutgoingCall {
  readonly callee: Callee;
  /** Whether they have not come yet. */
  isRinging = true;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(callee: Callee) {
    this.callee = callee;
  }

  /** A call between two people is held in their own chat, which Teams names after both. */
  findPlace(selfId: string): Meeting {
    const names = [selfId, this.callee.id].map((id) => id.replace(PERSON_RE, "").toLowerCase());
    const threadId = `19:${names.toSorted().join("_")}@unq.gbl.spaces`;
    return { groupChat: { threadId, messageId: null }, meetingInfo: null, meetingData: null };
  }

  ring(onGiveUp: () => void): void {
    if (this.isRinging) this.timer = setTimeout(onGiveUp, RING_LIMIT_MS);
  }

  /** Why a call that ends now was not taken. Gives nothing once they were in it. */
  explainEnding(news: Record<string, unknown>): string | undefined {
    return this.isRinging ? describeEnding(news) : undefined;
  }

  /** Follows who is in the call. Says whether they were in it and nobody else is left. */
  isLeftAlone(people: ReadonlyArray<CallPersonView>): boolean {
    const isAnyoneThere = people.some(({ isSelf, isOtherDevice }) => !isSelf && !isOtherDevice);
    if (!isAnyoneThere) return !this.isRinging;
    this.stop();
    this.isRinging = false;
    return false;
  }

  stop(): void {
    clearTimeout(this.timer);
  }
}
