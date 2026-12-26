import type { MeetingAskRoute, RsvpHorizonView } from "@airdust/contracts";

import { cancelOutboxMail } from "../outbox/cancelOutboxMail.ts";
import { signMail } from "../outbox/mailSignature.ts";
import { sendOnce } from "../outbox/sendOnce.ts";
import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import { cancelStagedChatMessage, stageChatMessage } from "../store/ChatCalendarMutations.ts";
import { stageNewMail } from "../store/InboxMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { resolveMailAccount, str } from "./rpcHelpers.ts";

interface Question {
  readonly sendId: string;
  readonly subject: string;
  readonly body: string;
}

function queueQuestion(
  ctx: DaemonRpcContext,
  meeting: RsvpHorizonView,
  route: MeetingAskRoute,
  { sendId, subject, body }: Question,
): { readonly outboxId: string; readonly state: string } {
  if (route.app !== "mail") {
    return stageChatMessage(ctx.store, { sendId, channelId: route.id, body });
  }
  const mail = { accountId: route.id, to: meeting.organizerEmail ?? "", subject, body };
  return sendOnce(ctx.store, { sendId, ...mail }, () =>
    stageNewMail(ctx.store, {
      ...mail,
      ...resolveMailAccount(ctx.store, mail),
      ...signMail(ctx, route.id, true),
    }),
  );
}

/**
 * Sends what the person wrote to the organiser of a meeting, through the outbox, and remembers
 * which time it asks for. It is refused when it would go another way than the person was shown.
 */
export function askOrganizer(ctx: DaemonRpcContext, p: Record<string, unknown>): unknown {
  const inviteId = str(p, "inviteId");
  const body = str(p, "body").trim();
  const meeting = queryRsvpHorizon(
    ctx.store.db,
    inviteId,
    ctx.nowMs(),
    ctx.mode === "local-fixtures",
  );
  const route = meeting?.askRoute;
  if (meeting === undefined || route === undefined || route.id !== str(p, "routeId")) {
    throw new Error("This meeting changed. Look at it again before you ask");
  }
  if (body === "") throw new Error("Write something first");
  const question = { sendId: str(p, "sendId"), subject: str(p, "subject"), body };
  const staged = queueQuestion(ctx, meeting, route, question);
  const ask = { inviteId, meetingStartAt: meeting.startAt, startAt: Number(p["startAt"]) };
  ctx.store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.meetingAsk', json(?)) WHERE id = ?`,
    )
    .run(JSON.stringify(ask), staged.outboxId);
  ctx.onOutboxStaged?.();
  ctx.onMutate();
  return { outboxId: staged.outboxId, state: staged.state };
}

/** Takes back a question that did not go out yet. */
export function takeBackAsk(ctx: DaemonRpcContext, p: Record<string, unknown>): unknown {
  const outboxId = str(p, "outboxId");
  const row = sqlGet<{ readonly kind: string }>(
    ctx.store.db,
    `SELECT kind FROM outbox WHERE id = ? AND json_extract(payload_json, '$.meetingAsk') IS NOT NULL`,
    outboxId,
  );
  if (row === undefined) return { cancelled: false };
  const { cancelled } =
    row.kind === "mail_new"
      ? cancelOutboxMail(ctx.store, outboxId)
      : cancelStagedChatMessage(ctx.store, { outboxId });
  ctx.onMutate();
  return { cancelled };
}
