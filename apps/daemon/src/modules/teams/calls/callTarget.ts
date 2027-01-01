import { asString } from "../../../formats/jsonValue.ts";
import { describeLookup } from "./callBodies.ts";
import type { CallLine } from "./CallLine.ts";
import { logCall } from "./callLog.ts";
import { locateMeeting, type Meeting } from "./meeting.ts";
import type { Callee, OutgoingCall } from "./OutgoingCall.ts";

/** Where a call is held, whom to ring for it, and where to ask to be let in. */
export interface FoundCall {
  readonly place: Meeting;
  readonly callees: ReadonlyArray<Callee>;
  readonly joinUrl: string;
}

/** What finding a call takes: the open connection, and a way to ask Teams about it. */
export interface CallSearch {
  readonly line: CallLine;
  readonly callService: string;
  readonly ask: (url: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** What a call goes to: a meeting, or someone who is rung. */
export interface CallTarget {
  readonly outgoing?: OutgoingCall;
  readonly find: (search: CallSearch) => Promise<FoundCall>;
}

/** Teams says where a meeting is held. */
export function aimAtMeeting(meeting: Meeting): CallTarget {
  return {
    find: async ({ line, callService, ask }) => {
      const found = await ask(callService, describeLookup(meeting, line));
      logCall("found the meeting");
      const joinUrl = asString(found["conversationController"]);
      return { place: locateMeeting(meeting, found), callees: [], joinUrl };
    },
  };
}

/** A call to a person starts with ringing them, so there is nothing to look up. */
export function aimAtPerson(outgoing: OutgoingCall): CallTarget {
  return {
    outgoing,
    find: async ({ line, callService }) => ({
      place: outgoing.findPlace(line.self.id),
      callees: [outgoing.callee],
      joinUrl: callService,
    }),
  };
}
