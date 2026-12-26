import * as Schema from "effect/Schema";

import {
  type CalendarEventView,
  MeetingAnswerInput,
  MeetingCancelInput,
  MeetingChangeInput,
  NewMeetingInput,
} from "@airdust/contracts";

import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { ensureTeamsSession } from "../adapters/teams/teamsApi.ts";
import { fetchTeamsBusyTimes } from "../adapters/teams/teamsBusyTimes.ts";
import { parseTeamsAccountId } from "../adapters/teams/tokenCrypto.ts";
import { sendMeetingAgain, takeBackMeetingSend } from "../outbox/heldMeeting.ts";
import { readSendsAt } from "../outbox/sendGrace.ts";
import {
  stageMailMeetingCancel,
  stageMailMeetingChange,
  stageNewMailMeeting,
} from "../outbox/stageMailMeeting.ts";
import { queryAnyMeeting, queryMailCalendars } from "../store/MailMeetingQueries.ts";
import {
  stageMeetingAnswer,
  stageMeetingCancel,
  stageMeetingChange,
  stageNewMeeting,
} from "../store/MeetingMutations.ts";
import { queryMeetingCalendars } from "../store/MeetingQueries.ts";
import { findQueuedMeeting, type QueuedMeeting } from "../store/meetingQueue.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { requireEvent, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const MAX_PEOPLE_ASKED = 20;
const decodeAnswer = Schema.decodeUnknownSync(MeetingAnswerInput);
const decodeNew = Schema.decodeUnknownSync(NewMeetingInput);
const decodeChange = Schema.decodeUnknownSync(MeetingChangeInput);
const decodeCancel = Schema.decodeUnknownSync(MeetingCancelInput);

/** Also says when it goes out, so the window offers to undo it for exactly as long. */
function afterQueue(ctx: DaemonRpcContext, queued: QueuedMeeting) {
  if (queued.state === "pending_undo") ctx.onOutboxStaged?.();
  ctx.onMutate();
  return { ...queued, sendsAt: readSendsAt(ctx.store, queued.outboxId) };
}

/** Asking twice gives the same answer, also when the first time already took the event away. */
function stageForEvent<T extends { readonly sendId: string; readonly eventId: string }>(
  ctx: DaemonRpcContext,
  input: T,
  stage: (store: StoreDb, event: CalendarEventView, input: T) => QueuedMeeting,
) {
  const queued = findQueuedMeeting(ctx.store, input.sendId);
  return afterQueue(ctx, queued ?? stage(ctx.store, requireEvent(ctx, input.eventId), input));
}

const isByMail = (store: StoreDb, event: CalendarEventView) =>
  queryAnyMeeting(store.db, event).mailAccountId !== undefined;

/** People are invited through Teams when the calendar belongs to it, and otherwise by mail. */
function stageNew(store: StoreDb, input: NewMeetingInput): QueuedMeeting {
  const isTeams = queryMeetingCalendars(store.db).some(
    ({ calendarAccountId }) => calendarAccountId === input.calendarAccountId,
  );
  return isTeams ? stageNewMeeting(store, input) : stageNewMailMeeting(store, input);
}

function stageChange(store: StoreDb, event: CalendarEventView, input: MeetingChangeInput) {
  const stage = isByMail(store, event) ? stageMailMeetingChange : stageMeetingChange;
  return stage(store, event, input);
}

function stageCancel(store: StoreDb, event: CalendarEventView, input: MeetingCancelInput) {
  const stage = isByMail(store, event) ? stageMailMeetingCancel : stageMeetingCancel;
  return stage(store, event, input);
}

/** Tells the window how it ended either way, since other sends can be settled on the way. */
async function sendAgain(ctx: DaemonRpcContext, outboxId: string) {
  try {
    const queued = await sendMeetingAgain(ctx.store, outboxId);
    if (queued.state === "confirmed") ctx.onSendNow?.();
    return afterQueue(ctx, { outboxId, ...queued });
  } finally {
    refreshInviteInbox(ctx.store, ctx.nowMs());
    ctx.onMutate();
  }
}

async function askBusyTimes(ctx: DaemonRpcContext, p: Record<string, unknown>) {
  const emails = (Array.isArray(p["emails"]) ? p["emails"] : [])
    .filter((email): email is string => typeof email === "string" && email.includes("@"))
    .slice(0, MAX_PEOPLE_ASKED);
  const nobodyKnown = emails.map((email) => ({ email, isKnown: false, busy: [] }));
  const account = sqlGet<{ readonly id: string }>(
    ctx.store.db,
    `SELECT id FROM accounts WHERE id = ? AND source = 'teams' AND enabled = 1`,
    str(p, "teamsAccountId"),
  );
  const identity = parseTeamsAccountId(account?.id ?? "");
  const { fromMs, toMs } = p;
  const canAsk = ctx.mode === "live" && identity !== undefined && emails.length > 0;
  if (!canAsk || typeof fromMs !== "number" || typeof toMs !== "number") return nobodyKnown;
  try {
    const session = await ensureTeamsSession(identity.tenantId, identity.oid);
    return await fetchTeamsBusyTimes(session, { emails, fromMs, toMs });
  } catch {
    return nobodyKnown;
  }
}

/** Handlers for everything that goes through the Teams account an event belongs to. */
export const MEETING_RPC_HANDLERS: Record<string, RpcHandler> = {
  "meetings.get": (ctx, p) => queryAnyMeeting(ctx.store.db, requireEvent(ctx, str(p, "eventId"))),
  "meetings.listCalendars": (ctx) => queryMeetingCalendars(ctx.store.db),
  "meetings.listMailCalendars": (ctx) => queryMailCalendars(ctx.store.db),
  "meetings.listBusyTimes": askBusyTimes,
  "meetings.answer": (ctx, p) => stageForEvent(ctx, decodeAnswer(p), stageMeetingAnswer),
  "meetings.create": (ctx, p) => afterQueue(ctx, stageNew(ctx.store, decodeNew(p))),
  "meetings.change": (ctx, p) => {
    const input = decodeChange(p);
    return afterQueue(ctx, stageChange(ctx.store, requireEvent(ctx, input.eventId), input));
  },
  "meetings.cancel": (ctx, p) => stageForEvent(ctx, decodeCancel(p), stageCancel),
  "meetings.takeBack": (ctx, p) => {
    const result = takeBackMeetingSend(ctx.store, str(p, "outboxId"));
    ctx.onMutate();
    return result;
  },
  "meetings.sendAgain": (ctx, p) => sendAgain(ctx, str(p, "outboxId")),
};
