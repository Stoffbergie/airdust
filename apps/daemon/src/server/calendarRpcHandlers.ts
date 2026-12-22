import type { RsvpStatus } from "@airdust/contracts";

import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import {
  queryCalendarEventById,
  queryVisibleCalendarEvents,
  resolveDayWindow,
} from "../store/CalendarViewQuery.ts";
import {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  upsertLocalCalendarEvent,
} from "../store/ChatCalendarMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { buildCalendarMutation, optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

/** Calendar RPC handlers registered on `DaemonRpcHandlers`. */
export const CALENDAR_RPC_HANDLERS: Record<string, RpcHandler> = {
  "calendar.listDays": (ctx, p) => {
    const window = resolveDayWindow({
      fromDateKey: str(p, "fromDateKey"),
      dayCount: typeof p["dayCount"] === "number" ? p["dayCount"] : 1,
      useUtc: ctx.mode === "local-fixtures",
    });
    ctx.onCalendarViewed?.(window);
    return queryVisibleCalendarEvents(ctx.store.db, {
      rangeStartMs: window.fromMs,
      rangeEndMs: window.toMs,
      mode: ctx.mode,
      nowMs: ctx.nowMs(),
    });
  },
  "calendar.getEvent": (ctx, p) => {
    const eventId = str(p, "eventId");
    return (
      queryCalendarEventById(ctx.store.db, {
        eventId: ctx.resolveCalendarEventId?.(eventId) ?? eventId,
        mode: ctx.mode,
        nowMs: ctx.nowMs(),
      }) ?? null
    );
  },
  "calendar.getHorizon": (ctx, p) =>
    queryRsvpHorizon(
      ctx.store.db,
      str(p, "inviteId"),
      ctx.nowMs(),
      ctx.mode === "local-fixtures",
    ) ?? null,
  "calendar.setRsvp": (ctx, p) => {
    setCalendarRsvp(ctx.store, {
      inviteId: str(p, "inviteId"),
      status: str(p, "status", "pending") as RsvpStatus,
      proposedSlotLabel: optStr(p, "proposedSlotLabel"),
      nowMs: ctx.nowMs(),
      useUtc: ctx.mode === "local-fixtures",
    });
    return mutate(ctx);
  },
  "calendar.upsertEvent": async (ctx, p) => {
    const rawId = typeof p["id"] === "string" ? p["id"].trim() : "";
    const isNew = rawId.length === 0;
    const mutation = buildCalendarMutation(
      isNew ? p : { ...p, id: ctx.resolveCalendarEventId?.(rawId) ?? rawId },
    );
    const eventId = upsertLocalCalendarEvent(ctx.store, mutation, ctx.mode === "local-fixtures");
    ctx.onMutate();
    const writeback = await ctx.onCalendarUpsertWriteback?.(eventId, isNew);
    const finalEventId = ctx.resolveCalendarEventId?.(eventId) ?? eventId;
    return mutate(ctx, {
      eventId: finalEventId,
      ...(writeback !== undefined ? { writeback } : {}),
    });
  },
  "calendar.deleteEvent": async (ctx, p) => {
    const rawId = str(p, "eventId");
    const eventId = ctx.resolveCalendarEventId?.(rawId) ?? rawId;
    const existing = sqlGet<{ readonly provider_event_id: string }>(
      ctx.store.db,
      `SELECT provider_event_id FROM calendar_events WHERE id = ?`,
      eventId,
    );
    deleteLocalCalendarEvent(ctx.store, eventId);
    ctx.onMutate();
    const writeback = await ctx.onCalendarDeleteWriteback?.(eventId, existing?.provider_event_id);
    return mutate(ctx, { ok: true, ...(writeback !== undefined ? { writeback } : {}) });
  },
};
