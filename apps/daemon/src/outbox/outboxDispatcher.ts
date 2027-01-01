// @effect-diagnostics globalDate:off
import { sendQueuedReaction } from "../adapters/chatReactions.ts";
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { sendSlackOutboxRow } from "../adapters/slack/slackSend.ts";
import { sendTeamsOutboxRow } from "../adapters/teams/teamsSend.ts";
import { sendTeamsMeeting } from "../adapters/teams/teamsSendMeeting.ts";
import { sendWhatsAppOutboxRow } from "../adapters/whatsapp/whatsappSend.ts";
import { recordStep } from "../feedback/traceRecorder.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { HeldChats } from "./chatOutboxReconcile.ts";
import { checkEarlierSend, type SentCopyCheck } from "./heldMail.ts";
import { type MailSendRequest, sendMailViaAppleMail } from "./mailSendAdapter.ts";
import {
  isCalendarEvent,
  type MeetingCalendar,
  saveInCalendar,
  isLeftToCalendar,
  saveAnswer,
} from "./makeCalendarEvent.ts";
import type { OutboxLane } from "./outboxLanes.ts";
import {
  type ClaimedOutboxRow,
  type OutboxDeliveryOutcome,
  readChatMessage,
} from "./outboxPolicy.ts";
import { claimNextEligibleRow, persistDeliveryOutcome } from "./outboxQueueState.ts";
import { prepareMail } from "./prepareMail.ts";
import { queueAgain, readLimitMs } from "./queueAgain.ts";
import type { SendPace } from "./SendPace.ts";
import { watchPermission } from "./sendPermission.ts";
import { isMail, type MailAnswer } from "./waitingMail.ts";

export type { ClaimedOutboxRow };

const MAX_BATCH_PER_TICK = 5;
const CHAT_KINDS = new Set(["agent_draft_approve", "chat_message", "chat_thread_reply"]);

/** Injectable chat send adapter plugged into the single outbox dispatcher. */
export type OutboxChatSender = (row: ClaimedOutboxRow) => Promise<OutboxDeliveryOutcome>;

/** Options controlling one bounded outbox dispatch pass. */
export interface OutboxDispatchOptions {
  readonly mode: "live" | "local-fixtures";
  readonly dataDir: string;
  readonly runner: MailScriptRunner;
  readonly nowMs?: number | undefined;
  readonly mailSender?: ((req: MailSendRequest) => Promise<OutboxDeliveryOutcome>) | undefined;
  readonly chatSender?: OutboxChatSender | undefined;
  readonly hasSentCopy?: SentCopyCheck | undefined;
  readonly heldChatSources?: HeldChats | undefined;
  readonly isOffline?: (() => boolean) | undefined;
  readonly checkMail?: MailAnswer | undefined;
  readonly calendar?: MeetingCalendar | undefined;
  /** Which messages to send. All of them when left out. */
  readonly lane?: OutboxLane | undefined;
  /** How fast the accounts may send. As fast as it goes when left out. */
  readonly pace?: SendPace | undefined;
  /** Told each time a message leaves the queue for good, which others may have waited for. */
  readonly onSettled?: (() => void) | undefined;
}

async function deliverChatRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  const takeTurn = async () => options.pace?.takeTurn(row.accountId);
  if (options.chatSender !== undefined) return (await takeTurn()) ?? options.chatSender(row);
  const findRefusal = watchPermission(store, row, options.isOffline);
  const reaction = sendQueuedReaction(store, { ...row, takeTurn }, findRefusal);
  if (reaction !== undefined) return reaction;
  const read = readChatMessage(row, options.dataDir);
  if (read === undefined) return { status: "failed", reason: "error:file_missing" };
  const message = { ...read, takeTurn };
  if (row.accountId.startsWith("teams:")) return sendTeamsOutboxRow(store, message, findRefusal);
  if (row.accountId.startsWith("slack:")) return sendSlackOutboxRow(store, message, findRefusal);
  if (row.accountId.startsWith("whatsapp:")) {
    return sendWhatsAppOutboxRow(store, message, findRefusal);
  }
  return { status: "failed", reason: "error:transport_unavailable" };
}

async function deliverSingleClaimedRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  if (isMail(row.kind, row.payload)) {
    const earlier = checkEarlierSend(row, options.hasSentCopy);
    if (earlier !== undefined) return earlier;
    const findRefusal = watchPermission(store, row, options.isOffline);
    const next = await prepareMail(store, row, options.calendar);
    if ("status" in next) return next;
    const stopped = findRefusal();
    if (stopped !== undefined) return { status: "failed", reason: stopped };
    const sender =
      options.mailSender ??
      ((mailReq: MailSendRequest) =>
        sendMailViaAppleMail(mailReq, {
          dataDir: options.dataDir,
          runner: options.runner,
          findRefusal,
        }));
    return sender(next.request);
  }
  if (row.kind.startsWith("teams_meeting_")) {
    const takeTurn = async () => options.pace?.takeTurn(row.accountId);
    const findRefusal = watchPermission(store, row, options.isOffline);
    const sent = await sendTeamsMeeting(store, { ...row, takeTurn }, findRefusal);
    return isLeftToCalendar(row, sent) ? saveAnswer(store, row, options.calendar) : sent;
  }
  if (isCalendarEvent(row)) return saveInCalendar(store, row, options.calendar);
  const isChat = CHAT_KINDS.has(row.kind);
  return isChat
    ? deliverChatRow(store, row, options)
    : { status: "failed", reason: "error:transport_unavailable" };
}

/** Waits until the account of a lane may send again. Returns false when Airdust stopped meanwhile. */
async function waitUntilFree({ pace, lane }: OutboxDispatchOptions): Promise<boolean> {
  return pace === undefined || lane === undefined || pace.waitUntilFree(lane.accountId);
}

async function deliverOrDoubt(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  try {
    return await deliverSingleClaimedRow(store, row, options);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "dispatch_exception";
    return { status: "uncertain", reason };
  }
}

/**
 * Single lint-enforced outbox dispatcher. Atomically claims eligible `pending_undo` rows inside
 * `BEGIN IMMEDIATE` (re-checking `allowSend`, enabled account, and agent send policy), never
 * flushes historical `staged_no_send` rows, and never claims `uncertain` rows, which `DoubtSettler`
 * looks for first. A message only goes back to the queue from here when there is no doubt that it
 * did not go out: no connection was made, the sign-in is still being renewed, or `queueAgain` knows
 * the failure as one that passes.
 */
export async function dispatchPendingOutbox(
  store: StoreDb,
  options: OutboxDispatchOptions,
): Promise<{
  readonly claimed: number;
  readonly confirmed: number;
  readonly failed: number;
  readonly uncertain: number;
  /** Whether more can go out at once. Never when nothing could be reached. */
  readonly hasMore: boolean;
}> {
  if (options.mode !== "live") {
    return { claimed: 0, confirmed: 0, failed: 0, uncertain: 0, hasMore: false };
  }
  let claimed = 0;
  const done = { confirmed: 0, failed: 0, uncertain: 0 };
  const countDone = () => done.confirmed + done.failed + done.uncertain;
  const unreachedAccountIds = new Set<string>();

  while (countDone() < MAX_BATCH_PER_TICK && (await waitUntilFree(options))) {
    const row = claimNextEligibleRow(store, options, unreachedAccountIds);
    if (row === undefined) break;
    if (row === "refused") {
      options.onSettled?.();
      continue;
    }
    claimed += 1;
    const { sendingStops } = store;
    const startedAt = Date.now();
    const outcome = await deliverOrDoubt(store, row, options);
    recordStep({
      kind: "send",
      name: row.kind,
      params: { accountId: row.accountId },
      startedAt,
      error: outcome.status === "confirmed" ? undefined : outcome.reason,
    });
    const limitMs = outcome.status === "failed" ? readLimitMs(outcome) : undefined;
    if (limitMs !== undefined) options.pace?.holdFor(row.accountId, limitMs);
    const again =
      outcome.status === "failed"
        ? queueAgain(store, row, { ...outcome, sendingStops })
        : undefined;
    if (again === "unreached") unreachedAccountIds.add(row.accountId);
    if (again !== undefined) continue;
    done[persistDeliveryOutcome(store, row, outcome)] += 1;
    options.onSettled?.();
  }
  return { claimed, ...done, hasMore: countDone() === MAX_BATCH_PER_TICK };
}
