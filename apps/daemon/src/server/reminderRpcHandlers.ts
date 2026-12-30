import { KnownFailure } from "@airdust/shared/knownFailure";

import { openInReminders } from "../adapters/reminders/openReminder.ts";
import { refreshReminderInboxRow } from "../adapters/reminders/reminderInboxSync.ts";
import { takeFailedReminderRemovals } from "../adapters/reminders/reminderRemovals.ts";
import type { ReminderWriteback } from "../adapters/reminders/reminderWriteback.ts";
import {
  addReminderStep,
  removeReminderStep,
  setReminderFlag,
  setReminderStepDone,
} from "../store/ReminderExtras.ts";
import { queryReminderOrigin } from "../store/ReminderOriginQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function requireWriteback(ctx: DaemonRpcContext): ReminderWriteback {
  if (ctx.reminderWriteback === undefined) {
    throw new KnownFailure("Sample reminders are not in Apple Reminders");
  }
  return ctx.reminderWriteback;
}

function readShownReminder(p: Record<string, unknown>) {
  return { id: str(p, "id"), title: str(p, "title") };
}

function readTime(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

/** RPC methods that change a reminder in Apple Reminders, or what Airdust keeps with it. */
export const REMINDER_RPC_HANDLERS: Record<string, RpcHandler> = {
  "reminders.create": async (ctx, p) => {
    const title = str(p, "title").trim();
    if (title.length === 0) throw new KnownFailure("Write what to remind you of");
    const reminder = { title, notes: optStr(p, "notes"), dueMs: readTime(p["dueAt"]) };
    const id = await requireWriteback(ctx)
      .create(reminder, optStr(p, "fromItemId"))
      .finally(ctx.onMutate);
    return id === undefined ? { state: "needs_access" } : { state: "created", id };
  },
  "reminders.getOrigin": (ctx, p) => queryReminderOrigin(ctx.store.db, str(p, "id")) ?? null,
  "reminders.change": async (ctx, p) => {
    const { isCompleted } = p;
    return requireWriteback(ctx)
      .change(readShownReminder(p), {
        isCompleted: typeof isCompleted === "boolean" ? isCompleted : undefined,
        dueMs: readTime(p["dueAt"]),
      })
      .finally(ctx.onMutate);
  },
  "reminders.open": async (ctx, p) => {
    requireWriteback(ctx);
    await openInReminders(str(p, "id"));
    return { ok: true };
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
