import { KnownFailure } from "@airdust/shared/knownFailure";

import { DRAFT_EVENT_KINDS } from "../store/meetingPayload.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readQueuedReaction, sendHeldReaction } from "./agentReaction.ts";
import { sendHeldChat } from "./heldChat.ts";
import { type SentCopyCheck, sendHeldMail } from "./heldMail.ts";
import { checkUncertainEvent, sendMeetingAgain } from "./heldMeeting.ts";
import { CHAT_KINDS, readRow } from "./outboxItemActions.ts";
import { isMail } from "./waitingMail.ts";
import { LOOKING_FOR_ANSWERS } from "./waitReasons.ts";

/**
 * Queues a held message again, or sends one without looking for an answer first. Any other that is
 * queued already only has to wait for its turn.
 */
export async function sendOutboxItem(
  store: StoreDb,
  outboxId: string,
  hasSentCopy: SentCopyCheck,
): Promise<{ readonly state: string }> {
  const { kind, state, provider_ref: reason, payload } = readRow(store, outboxId);
  if (state === "pending_undo" && reason !== LOOKING_FOR_ANSWERS) return { state };
  if (readQueuedReaction(payload) !== undefined) return sendHeldReaction(store, outboxId);
  if (state === "uncertain" && kind === "agent_draft_approve" && !isMail(kind, payload)) {
    throw new KnownFailure(
      "Airdust cannot tell whether this was sent. Look in the conversation first",
    );
  }
  if (DRAFT_EVENT_KINDS.includes(kind)) {
    return (await checkUncertainEvent(store, outboxId)) ?? sendMeetingAgain(store, outboxId);
  }
  return CHAT_KINDS.has(kind)
    ? sendHeldChat(store, outboxId)
    : sendHeldMail(store, outboxId, hasSentCopy);
}
