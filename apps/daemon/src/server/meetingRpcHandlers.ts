import * as Schema from "effect/Schema";

import {
  type CalendarEventView,
  MeetingAnswerInput,
  MeetingCancelInput,
  MeetingChangeInput,
  NewMeetingInput,
} from "@airdust/contracts";

import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { sendMeetingAgain, takeBackMeetingSend } from "../outbox/heldMeeting.ts";
import { queryCalendarEvent } from "../store/CalendarQueries.ts";
import {
  findQueuedMeeting,
  type QueuedMeeting,
  stageMeetingAnswer,
  stageMeetingCancel,
  stageMeetingChange,
  stageNewMeeting,
} from "../store/MeetingMutations.ts";
import { queryMeeting, queryMeetingCalendars } from "../store/MeetingQueries.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodeAnswer = Schema.decodeUnknownSync(MeetingAnswerInput);
const decodeNew = Schema.decodeUnknownSync(NewMeetingInput);
const decodeChange = Schema.decodeUnknownSync(MeetingChangeInput);
const decodeCancel = Schema.decodeUnknownSync(MeetingCancelInput);

function requireEvent(ctx: DaemonRpcContext, eventId: string): CalendarEventView {
  const event = queryCalendarEvent(ctx.store.db, {
    id: eventId,
    nowMs: ctx.nowMs(),
    useUtc: ctx.mode === "local-fixtures",
  });
  if (event === undefined) throw new Error("This event is no longer in your calendar");
  return event;
}

function afterQueue<T extends { readonly state: string }>(ctx: DaemonRpcContext, queued: T): T {
  if (queued.state === "pending_undo") ctx.onOutboxStaged?.();
  ctx.onMutate();
  return queued;
}

/** Asking twice gives the same answer, also when the first time already took the event away. */
function stageForEvent<T extends { readonly sendId: string; readonly eventId: string }>(
  ctx: DaemonRpcContext,
  input: T,
  stage: (store: StoreDb, event: CalendarEventView, input: T) => QueuedMeeting,
): QueuedMeeting {
  const queued = findQueuedMeeting(ctx.store, input.sendId);
  return afterQueue(ctx, queued ?? stage(ctx.store, requireEvent(ctx, input.eventId), input));
}

/** Tells the window how it ended either way, since other sends can be settled on the way. */
async function sendAgain(ctx: DaemonRpcContext, outboxId: string) {
  try {
    return afterQueue(ctx, await sendMeetingAgain(ctx.store, outboxId));
  } finally {
    refreshInviteInbox(ctx.store, ctx.nowMs());
    ctx.onMutate();
  }
}

/** Handlers for everything that goes through the Teams account an event belongs to. */
export const MEETING_RPC_HANDLERS: Record<string, RpcHandler> = {
  "meetings.get": (ctx, p) => queryMeeting(ctx.store.db, requireEvent(ctx, str(p, "eventId"))),
  "meetings.listCalendars": (ctx) => queryMeetingCalendars(ctx.store.db),
  "meetings.answer": (ctx, p) => stageForEvent(ctx, decodeAnswer(p), stageMeetingAnswer),
  "meetings.create": (ctx, p) => afterQueue(ctx, stageNewMeeting(ctx.store, decodeNew(p))),
  "meetings.change": (ctx, p) => stageForEvent(ctx, decodeChange(p), stageMeetingChange),
  "meetings.cancel": (ctx, p) => stageForEvent(ctx, decodeCancel(p), stageMeetingCancel),
  "meetings.takeBack": (ctx, p) => {
    const result = takeBackMeetingSend(ctx.store, str(p, "outboxId"));
    ctx.onMutate();
    return result;
  },
  "meetings.sendAgain": (ctx, p) => sendAgain(ctx, str(p, "outboxId")),
};
