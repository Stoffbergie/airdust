// @effect-diagnostics cryptoRandomUUID:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MeetingAnswer, MeetingAnswerInput } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { tell } from "../../../window/headerNotices.ts";
import { showFailure } from "../../../window/notices.ts";
import { tellSent } from "../../mail/reply/heldMailActions.ts";

/** Something that is on its way to others, unless it waits for a connection. */
export interface QueuedSend {
  readonly outboxId: string;
  readonly state: string;
  readonly isWaiting?: boolean;
  readonly eventId?: string | undefined;
}

/** Runs something and says why when it fails. */
async function attempt(run: () => Promise<void>, failure: string): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (err) {
    showFailure(err, failure);
    return false;
  }
}

export async function takeBackSend(outboxId: string): Promise<boolean> {
  try {
    const { isTakenBack } = await callDaemonRpc<{ readonly isTakenBack: boolean }>(
      "meetings.takeBack",
      { outboxId },
    );
    tell(isTakenBack ? "Nothing was sent" : "This was already sent");
    return isTakenBack;
  } catch (err) {
    showFailure(err, "Could not take it back");
    return false;
  }
}

/** Says that something went to others, or that it waits for a connection. */
export function announceSend({ outboxId, state, isWaiting }: QueuedSend, label: string): void {
  if (state === "staged_no_send") {
    tell("Kept here. Sending is off, so nobody hears about it");
    return;
  }
  if (state === "confirmed" || state === "dispatching" || state === "uncertain") {
    tell("Already sent");
    return;
  }
  if (state === "failed") {
    throw new KnownFailure("Sending failed. Check the outbox before trying again");
  }
  if (state !== "pending_undo") {
    throw new KnownFailure("A newer change already took the place of this one");
  }
  tellSent(label, isWaiting, () => takeBackSend(outboxId));
}

/** Records an RSVP locally for sample fixture events. */
export function answerSampleInvite(
  inviteId: string,
  status: MeetingAnswer | "proposed",
  proposedSlotLabel?: string,
): Promise<boolean> {
  return attempt(async () => {
    await callDaemonRpc("calendar.setRsvp", {
      inviteId,
      status,
      ...(proposedSlotLabel !== undefined && { proposedSlotLabel }),
    });
  }, "Your answer could not be saved");
}

/** Answers an invite, and asks for another time when there is one. */
export function answerMeeting(
  eventId: string,
  answer: MeetingAnswer,
  proposed?: { readonly startAt: number; readonly endAt: number },
): Promise<boolean> {
  const input: MeetingAnswerInput = {
    sendId: crypto.randomUUID(),
    eventId,
    answer,
    ...(proposed && { proposedStartAt: proposed.startAt, proposedEndAt: proposed.endAt }),
  };
  return attempt(async () => {
    const queued = await callDaemonRpc<QueuedSend>("meetings.answer", { ...input });
    announceSend(
      queued,
      proposed === undefined ? "Your answer was sent" : "Your question was sent",
    );
  }, "Your answer could not be sent");
}

export function cancelMeeting(eventId: string): Promise<boolean> {
  return attempt(async () => {
    const input = { sendId: crypto.randomUUID(), eventId };
    announceSend(
      await callDaemonRpc<QueuedSend>("meetings.cancel", input),
      "Everyone hears that it is cancelled",
    );
  }, "The meeting could not be cancelled");
}

/** Sends again what did not go out. What is not known yet is looked up first. */
export function sendAgain(outboxId: string): Promise<boolean> {
  return attempt(async () => {
    const queued = await callDaemonRpc<QueuedSend>("meetings.sendAgain", { outboxId });
    if (queued.state === "confirmed") tell("It did go out");
    else if (queued.state === "failed") tell("It did not go out");
    else announceSend(queued, "Sent again");
  }, "It could not be sent");
}
