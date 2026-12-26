import { cancelOutboxMail } from "../outbox/cancelOutboxMail.ts";
import { signMail } from "../outbox/mailSignature.ts";
import { sendOnce } from "../outbox/sendOnce.ts";
import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import { stageNewMail } from "../store/InboxMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { resolveMailAccount, str } from "./rpcHelpers.ts";

/**
 * Sends what the person wrote to the organiser of a meeting, by mail through the outbox, and
 * remembers which time it asks for. It is refused when it would go out from another mailbox than
 * the person was shown.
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
  const sendId = str(p, "sendId");
  const mail = {
    accountId: route.id,
    to: meeting.organizerEmail ?? "",
    subject: str(p, "subject"),
    body,
  };
  const staged = sendOnce(ctx.store, { sendId, ...mail }, () =>
    stageNewMail(ctx.store, {
      ...mail,
      ...resolveMailAccount(ctx.store, mail),
      ...signMail(ctx, route.id, p["withSignature"]),
    }),
  );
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
