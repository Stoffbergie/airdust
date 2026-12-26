import { takeFailedReminderRemovals } from "../adapters/reminders/reminderRemovals.ts";
import type { ReminderWriteback } from "../adapters/reminders/reminderWriteback.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function requireWriteback(ctx: DaemonRpcContext): ReminderWriteback {
  if (ctx.reminderWriteback === undefined) {
    throw new Error("Sample reminders are not in Apple Reminders");
  }
  return ctx.reminderWriteback;
}

function readShownReminder(p: Record<string, unknown>) {
  return { id: str(p, "id"), title: str(p, "title") };
}

/** RPC methods that change a reminder in Apple Reminders. */
export const REMINDER_RPC_HANDLERS: Record<string, RpcHandler> = {
  "reminders.change": async (ctx, p) => {
    const { isCompleted, dueAt } = p;
    const state = await requireWriteback(ctx)
      .change(readShownReminder(p), {
        isCompleted: typeof isCompleted === "boolean" ? isCompleted : undefined,
        dueMs: typeof dueAt === "number" && Number.isSafeInteger(dueAt) ? dueAt : undefined,
      })
      .finally(ctx.onMutate);
    return { state };
  },
  "reminders.remove": async (ctx, p) => {
    const state = await requireWriteback(ctx).remove(readShownReminder(p));
    ctx.onMutate();
    return { state };
  },
  "reminders.takeFailedRemovals": (ctx) => takeFailedReminderRemovals(ctx.store),
  "reminders.restore": (ctx, p) => {
    const ok = requireWriteback(ctx).restore(str(p, "id"));
    ctx.onMutate();
    return { ok };
  },
  "reminders.askForAccess": async (ctx) => {
    await requireWriteback(ctx).askForAccess();
    return { ok: true };
  },
};
