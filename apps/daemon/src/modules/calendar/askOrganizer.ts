import type { MeetingAskRoute } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { readPlainText } from "@airdust/shared/writing/writtenText";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { resolveMailAccount, str } from "../../server/rpcHelpers.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { stageNewMail } from "../inbox/store/InboxMutations.ts";
import { cancelOutboxMail } from "../outbox/mail/cancelOutboxMail.ts";
import { signMail } from "../outbox/mail/mailSignature.ts";
import { sendOnce } from "../outbox/sendOnce.ts";
import {
  cancelStagedChatMessage,
  stageChatMessage,
} from "../outbox/store/ChatCalendarMutations.ts";
import {
  CHANGED_IN_OUTBOX,
  DISCARDED_BEFORE,
  IS_CHANGED_SQL,
  IS_DISCARDED_SQL,
} from "../outbox/store/outboxMarks.ts";
import { queryRsvpHorizon } from "./store/CalendarHorizonQuery.ts";
import { type MeetingAskDetails, readMeetingAsk } from "./store/MeetingAskQuery.ts";

const ALREADY_SENT_ERROR =
  "An earlier version of this may have been sent already. This text is not sent yet";

const CROSS_ROUTE_ERRORS: Readonly<Record<"discarded" | "edited" | "replaced", string>> = {
  discarded: DISCARDED_BEFORE,
  edited: CHANGED_IN_OUTBOX,
  replaced: ALREADY_SENT_ERROR,
};

function checkAskTimes(ctx: DaemonRpcContext, ask: MeetingAskDetails): void {
  if (ask.meetingStartAt <= ctx.nowMs()) {
    throw new KnownFailure("This meeting has started, so it can no longer be moved");
  }
  if (!(ask.startAt > ctx.nowMs())) {
    throw new KnownFailure("That time has passed. Pick another one");
  }
}

/**
 * Refuses a question about a meeting that already started, for a time that is over, or next to one
 * that can still be taken back.
 */
function checkCanAsk(ctx: DaemonRpcContext, ask: MeetingAskDetails): void {
  checkAskTimes(ctx, ask);
  const earlier = readMeetingAsk(ctx.store.db, {
    inviteId: ask.inviteId,
    startAt: ask.meetingStartAt,
  });
  if (earlier !== undefined && ["waiting", "sending", "held"].includes(earlier.state)) {
    throw new KnownFailure("You already asked for another time. Undo that first");
  }
}

interface CrossRouteRow {
  readonly id: string;
  readonly kind: string;
  readonly state: string;
  readonly isChanged: number;
  readonly mayHaveBeenSent: number | null;
}

function detachOtherRouteSendId(
  ctx: DaemonRpcContext,
  row: CrossRouteRow,
  supersedeAsk = false,
): void {
  if (row.kind === "chat_message") {
    const sql = supersedeAsk
      ? `UPDATE outbox SET payload_json = json_set(payload_json, '$.sendIdDetached', 1, '$.meetingAskSuperseded', 1) WHERE id = ?`
      : `UPDATE outbox SET payload_json = json_set(payload_json, '$.sendIdDetached', 1) WHERE id = ?`;
    ctx.store.db.prepare(sql).run(row.id);
    return;
  }
  const sql = supersedeAsk
    ? `UPDATE outbox SET op_id = id, payload_json = json_set(json_remove(payload_json, '$.sendId'), '$.meetingAskSuperseded', 1) WHERE id = ?`
    : `UPDATE outbox SET op_id = id, payload_json = json_remove(payload_json, '$.sendId') WHERE id = ?`;
  ctx.store.db.prepare(sql).run(row.id);
}

function cancelOtherRouteRow(ctx: DaemonRpcContext, row: CrossRouteRow): void {
  if (row.kind === "chat_message") cancelStagedChatMessage(ctx.store, { outboxId: row.id });
  else cancelOutboxMail(ctx.store, row.id);
}

type CrossRouteOutcome = "ok" | "discarded" | "edited" | "replaced";

function handleCrossRouteRow(
  ctx: DaemonRpcContext,
  row: CrossRouteRow,
  meetingAsk: MeetingAskDetails,
): CrossRouteOutcome {
  if (row.state === "cancelled") {
    detachOtherRouteSendId(ctx, row);
    return "discarded";
  }
  if (row.isChanged === 1) return "edited";
  if (row.state === "failed") {
    checkAskTimes(ctx, meetingAsk);
    detachOtherRouteSendId(ctx, row, true);
    return "ok";
  }
  const isCancelable =
    row.state === "staged_no_send" || (row.state === "pending_undo" && row.mayHaveBeenSent !== 1);
  if (isCancelable) {
    checkAskTimes(ctx, meetingAsk);
    cancelOtherRouteRow(ctx, row);
    detachOtherRouteSendId(ctx, row, true);
    return "ok";
  }
  detachOtherRouteSendId(ctx, row);
  return "replaced";
}

/** Prevents switching between chat and mail with the same draft id from sending twice. */
function guardCrossRouteSend(
  ctx: DaemonRpcContext,
  sendId: string,
  targetKind: "mail_new" | "chat_message",
  meetingAsk: MeetingAskDetails,
): void {
  const outcome = ctx.store.transaction<CrossRouteOutcome>(() => {
    const others = sqlAll<CrossRouteRow>(
      ctx.store.db,
      `SELECT id, kind, state, ${IS_CHANGED_SQL} AS isChanged,
         json_extract(payload_json, '$.mayHaveBeenSent') AS mayHaveBeenSent
       FROM outbox
       WHERE json_extract(payload_json, '$.sendId') = ?
         AND json_extract(payload_json, '$.sendIdDetached') IS NOT 1
         AND kind != ?
         AND (state != 'cancelled' OR ${IS_DISCARDED_SQL})
       ORDER BY rowid DESC`,
      sendId,
      targetKind,
    );
    for (const row of others) {
      const result = handleCrossRouteRow(ctx, row, meetingAsk);
      if (result !== "ok") return result;
    }
    return "ok";
  });
  if (outcome !== "ok") throw new KnownFailure(CROSS_ROUTE_ERRORS[outcome]);
}

interface Question {
  readonly sendId: string;
  readonly route: MeetingAskRoute;
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  readonly withSignature: unknown;
  readonly meetingAsk: MeetingAskDetails;
}

function askByMail(ctx: DaemonRpcContext, { route, sendId, withSignature, ...text }: Question) {
  guardCrossRouteSend(ctx, sendId, "mail_new", text.meetingAsk);
  const mail = { accountId: route.id, ...text };
  return sendOnce(ctx.store, { ...mail, sendId, withSignature }, () => {
    checkCanAsk(ctx, text.meetingAsk);
    return stageNewMail(ctx.store, {
      ...mail,
      ...resolveMailAccount(ctx.store, mail),
      ...signMail(ctx, route.id, withSignature),
    });
  });
}

function askInChat(ctx: DaemonRpcContext, { route, sendId, body, meetingAsk }: Question) {
  guardCrossRouteSend(ctx, sendId, "chat_message", meetingAsk);
  return stageChatMessage(ctx.store, {
    sendId,
    channelId: route.id,
    body,
    written: readPlainText(body),
    meetingAsk,
    beforeStage: () => checkCanAsk(ctx, meetingAsk),
  });
}

/**
 * Sends what the person wrote to the organiser of a meeting, in their chat or by mail, through the
 * outbox, and remembers which time it asks for. It is refused when the meeting, its organiser or
 * where it goes is another one than the person was shown.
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
    throw new KnownFailure("This meeting changed. Look at it again before you ask");
  }
  if (body.trim() === "") throw new KnownFailure("Write something first");
  const meetingAsk = { inviteId, meetingStartAt: meeting.startAt, startAt: Number(p["startAt"]) };
  const question = {
    sendId: str(p, "sendId"),
    route,
    to: meeting.organizerEmail ?? "",
    subject: str(p, "subject"),
    body,
    withSignature: p["withSignature"],
    meetingAsk,
  };
  const staged = route.kind === "mail" ? askByMail(ctx, question) : askInChat(ctx, question);
  ctx.onOutboxStaged?.();
  ctx.onMutate();
  return { outboxId: staged.outboxId, state: staged.state };
}

/** Takes back a question that did not go out yet. */
export function takeBackAsk(ctx: DaemonRpcContext, p: Record<string, unknown>): unknown {
  const outboxId = str(p, "outboxId");
  const ask = sqlGet<{
    readonly kind: string;
    readonly state: string;
    readonly mayHaveBeenSent: number | null;
  }>(
    ctx.store.db,
    `SELECT kind, state, json_extract(payload_json, '$.mayHaveBeenSent') AS mayHaveBeenSent
     FROM outbox WHERE id = ? AND json_extract(payload_json, '$.meetingAsk') IS NOT NULL`,
    outboxId,
  );
  if (ask === undefined) return { cancelled: false };
  let cancelled: boolean;
  if (ask.kind !== "chat_message") {
    cancelled = cancelOutboxMail(ctx.store, outboxId).cancelled;
  } else if (ask.state === "pending_undo" && ask.mayHaveBeenSent === 1) {
    cancelled = ctx.store.cancelOutboxEntry(outboxId);
  } else {
    cancelled = cancelStagedChatMessage(ctx.store, { outboxId }).cancelled;
  }
  ctx.onMutate();
  return { cancelled };
}
