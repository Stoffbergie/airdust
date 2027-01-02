import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { StoreDb } from "../../store/StoreDb.ts";
import { DRAFT_EVENT_KINDS } from "../calendar/store/meetingPayload.ts";
import { checkUncertainEvent, sendMeetingAgain } from "./calendar/heldMeeting.ts";
import { readQueuedReaction, sendHeldReaction } from "./chat/agentReaction.ts";
import { sendHeldChat } from "./chat/heldChat.ts";
import { type SentCopyCheck, sendHeldMail } from "./mail/heldMail.ts";
import { isMail } from "./mail/waitingMail.ts";
import { CHAT_KINDS, readRow } from "./outboxItemActions.ts";
import { LOOKING_FOR_ANSWERS } from "./waitReasons.ts";

/**
 * Queues a held message again, or sends one without looking for an answer first. Any other that is
 * queued already only has to wait for its turn.
 */
export async function sendOutboxItem(
  store: StoreDb,
  outboxId: string,
  {
    hasSentCopy,
    withoutQuote,
  }: { readonly hasSentCopy: SentCopyCheck; readonly withoutQuote?: boolean | undefined },
): Promise<{ readonly state: string }> {
  const { kind, state, provider_ref: reason, payload } = readRow(store, outboxId);
  if (state === "pending_undo" && reason !== LOOKING_FOR_ANSWERS) return { state };
  if (readQueuedReaction(payload) !== undefined) return sendHeldReaction(store, outboxId);
  if (state === "uncertain" && kind === "agent_draft_approve" && !isMail(kind, payload)) {
    throw new KnownFailure("This was sent a moment ago. Try again in a minute");
  }
  if (DRAFT_EVENT_KINDS.includes(kind)) {
    return (await checkUncertainEvent(store, outboxId)) ?? sendMeetingAgain(store, outboxId);
  }
  return CHAT_KINDS.has(kind)
    ? sendHeldChat(store, outboxId, { withoutQuote })
    : sendHeldMail(store, outboxId, hasSentCopy);
}
