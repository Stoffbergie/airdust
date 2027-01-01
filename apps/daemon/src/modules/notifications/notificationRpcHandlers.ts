import type { NotificationsView } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writing/writtenText";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { optStr, str } from "../../server/rpcHelpers.ts";
import { silenceCall } from "../calls/store/incomingCalls.ts";
import { markInboxItem } from "../inbox/inboxTriageRpcHandlers.ts";
import { stageChatOutboxMessage } from "../outbox/chat/heldChat.ts";
import { readNotificationAccess } from "./macNotifier.ts";
import { listQuietApps } from "./quietApps.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

async function readView({ notifier }: DaemonRpcContext): Promise<NotificationsView> {
  if (notifier === undefined) return { isOn: false, access: "unavailable", quietApps: [] };
  const access = await readNotificationAccess({ ask: false });
  return { isOn: notifier.isOn, access, quietApps: await listQuietApps() };
}

/** Has macOS ask, and turns notifications on for what came in since, once they are allowed. */
async function turnOn({ notifier, nowMs }: DaemonRpcContext): Promise<NotificationsView> {
  const pressedAtMs = nowMs();
  const access = await readNotificationAccess({ ask: true });
  if (notifier === undefined || access === "unavailable") {
    throw new Error("Airdust could not ask macOS. Try again");
  }
  notifier.turn(access === "granted", pressedAtMs);
  return { isOn: notifier.isOn, access, quietApps: await listQuietApps() };
}

/** RPCs for the notifications of macOS. Only turning them on can bring up its question. */
export const NOTIFICATION_RPC_HANDLERS: Record<string, RpcHandler> = {
  "notifications.get": (ctx) => readView(ctx),
  "notifications.set": (ctx, p) => {
    if (p["isOn"] === true) return turnOn(ctx);
    ctx.notifier?.turn(false);
    ctx.onMutate();
    return readView(ctx);
  },
  "notifications.reply": (ctx, p) => {
    const staged = stageChatOutboxMessage(ctx.store, ctx.dataDir, {
      sendId: str(p, "sendId"),
      channelId: str(p, "channelId"),
      parentId: optStr(p, "parentId"),
      params: { written: readPlainText(str(p, "text")) },
    });
    if (staged.state === "pending_undo") ctx.onOutboxStaged?.();
    ctx.replies?.follow(staged.outboxId);
    markInboxItem(ctx, { id: str(p, "id"), targetId: optStr(p, "targetId"), unread: false });
    ctx.onMutate();
    return { ok: true };
  },
  "notifications.findCall": (ctx, p) => ctx.calls?.find(str(p, "id")) ?? null,
  "notifications.silenceCall": (ctx, p) => {
    silenceCall(str(p, "id"));
    ctx.onMutate();
    return { ok: true };
  },
  "notifications.setInView": (ctx, p) => {
    ctx.notifier?.setInView({
      inboxId: optStr(p, "inboxId"),
      channelId: optStr(p, "channelId"),
      threadParentId: optStr(p, "threadParentId"),
      isTimelineHidden: p["isTimelineHidden"] === true,
    });
    return { ok: true };
  },
};
