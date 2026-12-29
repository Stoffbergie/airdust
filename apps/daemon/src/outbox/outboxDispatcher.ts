// @effect-diagnostics globalDate:off
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { sendSlackOutboxRow } from "../adapters/slack/slackSend.ts";
import { sendTeamsOutboxRow } from "../adapters/teams/teamsSend.ts";
import { sendTeamsMeeting } from "../adapters/teams/teamsSendMeeting.ts";
import { isTeamsSignInComing } from "../adapters/teams/teamsSignInRenewal.ts";
import { sendWhatsAppOutboxRow } from "../adapters/whatsapp/whatsappSend.ts";
import { recordStep } from "../feedback/traceRecorder.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { HeldChats } from "./chatOutboxReconcile.ts";
import { checkEarlierSend, type SentCopyCheck } from "./heldMail.ts";
import type { MeetingCalendar } from "./mailMeeting.ts";
import { removeCancelledEvents } from "./mailMeetingResult.ts";
import { type MailSendRequest, sendMailViaAppleMail } from "./mailSendAdapter.ts";
import type { OutboxLane } from "./outboxLanes.ts";
import {
  type ClaimedOutboxRow,
  type OutboxDeliveryOutcome,
  readChatMessage,
} from "./outboxPolicy.ts";
import { claimNextEligibleRow, persistDeliveryOutcome } from "./outboxQueueState.ts";
import { prepareMail } from "./prepareMail.ts";
import { watchPermission } from "./sendPermission.ts";
import { NEVER_CONNECTED, returnToQueue } from "./waitingForNetwork.ts";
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
  readonly undoGraceMs?: number | undefined;
  readonly mailSender?: ((req: MailSendRequest) => Promise<OutboxDeliveryOutcome>) | undefined;
  readonly chatSender?: OutboxChatSender | undefined;
  readonly hasSentCopy?: SentCopyCheck | undefined;
  readonly heldChatSources?: HeldChats | undefined;
  readonly isOffline?: (() => boolean) | undefined;
  readonly checkMail?: MailAnswer | undefined;
  readonly calendar?: MeetingCalendar | undefined;
  /** Which messages to send. All of them when left out. */
  readonly lane?: OutboxLane | undefined;
  /** Told each time a message leaves the queue for good, which others may have waited for. */
  readonly onSettled?: (() => void) | undefined;
}

async function deliverChatRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  if (options.chatSender !== undefined) return options.chatSender(row);
  const message = readChatMessage(row, options.dataDir);
  if (message === undefined) return { status: "failed", reason: "error:file_missing" };
  const findRefusal = watchPermission(store, row, options.isOffline);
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
  if (row.kind.startsWith("teams_meeting_")) return sendTeamsMeeting(store, row);
  const isChat = CHAT_KINDS.has(row.kind);
  return isChat
    ? deliverChatRow(store, row, options)
    : { status: "failed", reason: "error:transport_unavailable" };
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

/** Whether a message did not go out only because of the connection, or a sign-in being renewed. */
function canPassByItself({ accountId }: ClaimedOutboxRow, reason: string): boolean {
  if (reason === "error:signed_out") return isTeamsSignInComing(accountId);
  return reason === NEVER_CONNECTED;
}

/**
 * Single lint-enforced outbox dispatcher. Atomically claims eligible `pending_undo` rows inside
 * `BEGIN IMMEDIATE` (re-checking `allowSend`, enabled account, and agent send policy), never
 * flushes historical `staged_no_send` rows, and never auto-retries `uncertain` rows. A message goes
 * back to the queue only when no connection was made or the sign-in is still being renewed, which
 * leaves no doubt that it did not go out.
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

  while (countDone() < MAX_BATCH_PER_TICK) {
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
    if (outcome.status === "failed" && canPassByItself(row, outcome.reason)) {
      returnToQueue(store, row, sendingStops);
      unreachedAccountIds.add(row.accountId);
      continue;
    }
    done[persistDeliveryOutcome(store, row, outcome)] += 1;
    options.onSettled?.();
  }
  const isMainLane = options.lane === undefined || options.lane === "without_files";
  if (isMainLane) await removeCancelledEvents(store, options.calendar);
  return { claimed, ...done, hasMore: countDone() === MAX_BATCH_PER_TICK };
}
