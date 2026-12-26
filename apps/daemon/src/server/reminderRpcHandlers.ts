import { refreshReminderInboxRow } from "../adapters/reminders/reminderInboxSync.ts";
import { takeFailedReminderRemovals } from "../adapters/reminders/reminderRemovals.ts";
import type { ReminderWriteback } from "../adapters/reminders/reminderWriteback.ts";
import {
  addReminderStep,
  removeReminderStep,
  setReminderFlag,
  setReminderStepDone,
} from "../store/ReminderExtras.ts";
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

/** RPC methods that change a reminder in Apple Reminders, or what Airdust keeps with it. */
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
  "reminders.setFlagged": (ctx, p) => {
    setReminderFlag(ctx.store, str(p, "id"), p["isFlagged"] === true);
    refreshReminderInboxRow(ctx.store, str(p, "id"));
    ctx.onMutate();
    return { ok: true };
  },
  "reminders.addStep": (ctx, p) => {
    addReminderStep(ctx.store, str(p, "id"), str(p, "title"));
    ctx.onMutate();
    return { ok: true };
  },
  "reminders.setStepDone": (ctx, p) => {
    setReminderStepDone(ctx.store, str(p, "stepId"), p["isDone"] === true);
    ctx.onMutate();
    return { ok: true };
  },
  "reminders.removeStep": (ctx, p) => {
    removeReminderStep(ctx.store, str(p, "stepId"));
    ctx.onMutate();
    return { ok: true };
  },
  "reminders.askForAccess": async (ctx) => {
    await requireWriteback(ctx).askForAccess();
    return { ok: true };
  },
};
