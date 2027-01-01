import * as Schema from "effect/Schema";

import { CalendarAttachedItem, type RsvpStatus } from "@airdust/contracts";

import { askOrganizer, takeBackAsk } from "../../server/askOrganizer.ts";
import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { findRelated } from "../../server/findRelated.ts";
import {
  buildCalendarMutation,
  optStr,
  refuse,
  requireEvent,
  str,
} from "../../server/rpcHelpers.ts";
import { queryAttachedItems, setAttachedItems } from "../../store/CalendarAttachedItems.ts";
import { queryRsvpHorizon } from "../../store/CalendarHorizonQuery.ts";
import { queryCalendarPlaces } from "../../store/CalendarPlacesQuery.ts";
import {
  queryCalendarEventById,
  queryVisibleCalendarEvents,
  resolveDayWindow,
} from "../../store/CalendarViewQuery.ts";
import {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  upsertLocalCalendarEvent,
} from "../../store/ChatCalendarMutations.ts";
import {
  cancelPendingCreateBySendId,
  replacePendingLocalCreate,
} from "../../store/meetingQueue.ts";
import { getCalendarDisableGen, setSourceEnabled } from "../../store/SourceSwitches.ts";
import { searchPlaces } from "../places/applePlaces.ts";
import { askForCalendarAccess } from "./eventKitBridge.ts";
import { MEETING_RPC_HANDLERS } from "./meetingRpcHandlers.ts";

const decodeAttachedItems = Schema.decodeUnknownSync(Schema.Array(CalendarAttachedItem));

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

function readWindow(ctx: DaemonRpcContext, p: Record<string, unknown>) {
  return resolveDayWindow({
    fromDateKey: str(p, "fromDateKey"),
    dayCount: typeof p["dayCount"] === "number" ? p["dayCount"] : 1,
    useUtc: ctx.mode === "local-fixtures",
  });
}

/** Calendar RPC handlers registered on `DaemonRpcHandlers`. */
export const CALENDAR_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...MEETING_RPC_HANDLERS,
  "calendar.areDaysRead": (ctx, p) => ctx.isCalendarRead?.(readWindow(ctx, p)) ?? true,
  "calendar.listDays": (ctx, p) => {
    const window = readWindow(ctx, p);
    if (p["isAhead"] !== true) ctx.onCalendarViewed?.(window);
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
        eventId,
        mode: ctx.mode,
        nowMs: ctx.nowMs(),
      }) ?? null
    );
  },
  "calendar.listPlaces": (ctx) => queryCalendarPlaces(ctx.store.db, ctx.nowMs()),
  "calendar.searchPlaces": (ctx, p) =>
    ctx.connectivity.isOffline() ? { ok: false, places: [] } : searchPlaces(str(p, "words")),
  "calendar.listAttached": (ctx, p) =>
    queryAttachedItems(ctx.store.db, requireEvent(ctx, str(p, "eventId"))),
  "calendar.setAttached": (ctx, p) => {
    const event = requireEvent(ctx, str(p, "eventId"));
    setAttachedItems(ctx.store, event, decodeAttachedItems(p["items"]));
    return mutate(ctx);
  },
  "calendar.getHorizon": (ctx, p) =>
    queryRsvpHorizon(
      ctx.store.db,
      str(p, "inviteId"),
      ctx.nowMs(),
      ctx.mode === "local-fixtures",
    ) ?? null,
  "calendar.findRelated": findRelated,
  "calendar.askOrganizer": askOrganizer,
  "calendar.takeBackAsk": takeBackAsk,
  "calendar.openEvent": async (ctx, p) => {
    if (ctx.calendarWriteback === undefined) refuse("Sample events are not in Calendar");
    await ctx.calendarWriteback.openInCalendar(str(p, "eventId"));
    return { ok: true };
  },
  "calendar.askForAccess": async (ctx, p) => {
    const enableOnGrant = p["enableOnGrant"] === true;
    const disableGenBefore = getCalendarDisableGen();
    if (ctx.mode !== "live") {
      if (enableOnGrant) {
        setSourceEnabled(ctx.store, "calendar", true);
        ctx.onMutate();
      }
      return { ok: true, granted: true };
    }
    const granted = await askForCalendarAccess();
    const disabledDuringAsk = getCalendarDisableGen() !== disableGenBefore;
    if (granted && enableOnGrant && !disabledDuringAsk) {
      setSourceEnabled(ctx.store, "calendar", true);
    }
    await ctx.onRecheckPermissions?.();
    return { ok: true, granted };
  },
  "calendar.setRsvp": (ctx, p) => {
    if (ctx.mode !== "local-fixtures") refuse("Answer this invite in Calendar");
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
    const change = buildCalendarMutation(p);
    const cancelSendId = optStr(p, "cancelSendId");
    if (cancelSendId !== undefined) cancelPendingCreateBySendId(ctx.store, cancelSendId);
    if (change.id?.startsWith("ev-local-")) replacePendingLocalCreate(ctx.store, change.id);
    const eventId =
      ctx.calendarWriteback === undefined
        ? upsertLocalCalendarEvent(ctx.store, change)
        : (await ctx.calendarWriteback.save(change)).eventId;
    return mutate(ctx, { ok: true, eventId });
  },
  "calendar.deleteEvent": async (ctx, p) => {
    const eventId = str(p, "eventId");
    if (eventId.startsWith("ev-local-")) replacePendingLocalCreate(ctx.store, eventId);
    if (ctx.calendarWriteback === undefined) deleteLocalCalendarEvent(ctx.store, eventId);
    else await ctx.calendarWriteback.remove(eventId);
    return mutate(ctx);
  },
  "calendar.discardKeptEdit": async (ctx, p) => {
    await ctx.calendarWriteback?.discardKeptEdit(str(p, "eventId"));
    return mutate(ctx);
  },
};
