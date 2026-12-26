import { cancelOutboxMail } from "../outbox/cancelOutboxMail.ts";
import { signMail } from "../outbox/mailSignature.ts";
import { sendOnce } from "../outbox/sendOnce.ts";
import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import { stageNewMail } from "../store/InboxMutations.ts";
import { type MeetingAskDetails, readMeetingAsk } from "../store/MeetingAskQuery.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { resolveMailAccount, str } from "./rpcHelpers.ts";

/**
 * Refuses a new question once the meeting has started, about a time that is over, or next to one
 * that can still be taken back.
 */
function checkCanAsk(ctx: DaemonRpcContext, ask: MeetingAskDetails): void {
  if (ask.meetingStartAt <= ctx.nowMs()) {
    throw new Error("This meeting has started, so it can no longer be moved");
  }
  if (!(ask.startAt > ctx.nowMs())) {
    throw new Error("That time has passed. Pick another one");
  }
  const earlier = readMeetingAsk(ctx.store.db, {
    inviteId: ask.inviteId,
    startAt: ask.meetingStartAt,
  });
  if (earlier !== undefined && ["waiting", "sending", "held"].includes(earlier.state)) {
    throw new Error("You already asked for another time. Undo that first");
  }
}

/**
 * Sends what the person wrote to the organiser of a meeting, by mail through the outbox, and
 * remembers which time it asks for. It is refused when the meeting, its organiser or the mailbox is
 * another one than the person was shown.
 */
export function askOrganizer(ctx: DaemonRpcContext, p: Record<string, unknown>): unknown {
  const inviteId = str(p, "inviteId");
  const body = str(p, "body");
  const meeting = queryRsvpHorizon(
    ctx.store.db,
    inviteId,
    ctx.nowMs(),
    ctx.mode === "local-fixtures",
  );
  const route = meeting?.askRoute;
  const isAsShown =
    route?.id === str(p, "routeId") &&
    meeting?.startAt === p["meetingStartAt"] &&
    meeting?.organizerEmail === p["organizerEmail"];
  if (meeting === undefined || route === undefined || !isAsShown) {
    throw new Error("This meeting changed. Look at it again before you ask");
  }
  if (body.trim() === "") throw new Error("Write something first");
  const meetingAsk = { inviteId, meetingStartAt: meeting.startAt, startAt: Number(p["startAt"]) };
  const mail = {
    accountId: route.id,
    to: meeting.organizerEmail ?? "",
    subject: str(p, "subject"),
    body,
    meetingAsk,
  };
  const draft = { ...mail, sendId: str(p, "sendId"), withSignature: p["withSignature"] };
  const staged = sendOnce(ctx.store, draft, () => {
    checkCanAsk(ctx, meetingAsk);
    return stageNewMail(ctx.store, {
      ...mail,
      ...resolveMailAccount(ctx.store, mail),
      ...signMail(ctx, route.id, p["withSignature"]),
    });
  });
  ctx.onOutboxStaged?.();
  ctx.onMutate();
  return { outboxId: staged.outboxId, state: staged.state };
}

/** Takes back a question that did not go out yet. */
export function takeBackAsk(ctx: DaemonRpcContext, p: Record<string, unknown>): unknown {
  const outboxId = str(p, "outboxId");
  const ask = sqlGet(
    ctx.store.db,
    `SELECT 1 FROM outbox WHERE id = ? AND json_extract(payload_json, '$.meetingAsk') IS NOT NULL`,
    outboxId,
  );
  if (ask === undefined) return { cancelled: false };
  const { cancelled } = cancelOutboxMail(ctx.store, outboxId);
  ctx.onMutate();
  return { cancelled };
}
