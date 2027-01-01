import type { CalendarEventMutationInput, MeetingAnswer } from "@airdust/contracts";
import { KnownFailure, toFailure } from "@airdust/shared/knownFailure";

import { dropAttachedItems, moveAttachedItems } from "../../store/CalendarAttachedItems.ts";
import { mergeEventFields, resolveCalendarAccount } from "../../store/CalendarMutations.ts";
import { rememberArrivedMeetings } from "../../store/MeetingOverlay.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { noteOwnCalendarMove } from "../../store/timeAway.ts";
import {
  type EventKitCommand,
  type EventKitWritePayload,
  type EventKitWriteResult,
  resolveCalendarHelperPath,
  runEventKitCommandAsync,
} from "./eventKitBridge.ts";
import type { CalendarWindow } from "./eventKitSync.ts";

/** Runs one command against EventKit. Tests pass their own. */
export type EventKitWriteExecutor = (
  op: EventKitCommand,
  payload: EventKitWritePayload,
) => Promise<EventKitWriteResult>;

/** Reads the days of a change back from Apple Calendar, whether it was accepted or refused. */
export type ReadBack = (
  eventId: string | undefined,
  spans: ReadonlyArray<CalendarWindow>,
) => Promise<void>;

const NATIVE_ACCOUNT_PREFIX = "calendar:";
const LOCAL_EVENT_PREFIX = "ev-local-";

const FAILURE_MESSAGES: Record<string, string> = {
  calendar_permission_denied:
    "macOS does not let Airdust use your calendar. Allow it in System Settings, under Privacy & Security, Calendars.",
  calendar_access_not_asked:
    "Airdust does not have access to your calendar yet. Click Allow Calendar Access in Settings to turn it on.",
  calendar_not_writable: "This calendar is gone or cannot be changed",
  calendar_not_answerable: "Answer this invite in Calendar",
  event_not_found: "This event is no longer in Apple Calendar",
  helper_timeout: "Apple Calendar did not answer in time. Check the event before you try again.",
};

function throwRefusal({ ok, error }: EventKitWriteResult): void {
  if (ok) return;
  throw toFailure(FAILURE_MESSAGES[error ?? ""], "Apple Calendar did not accept this change", {
    cause: error,
  });
}

/** An event after it was saved. */
export interface SavedEvent {
  /** Which one it now is, when Apple Calendar already shows it. */
  readonly eventId?: string | undefined;
  readonly icalUid?: string | undefined;
}

export interface InviteAnswer {
  readonly eventId: string;
  readonly answer: MeetingAnswer;
  readonly isForSeries: boolean;
}

interface StoredEvent {
  readonly account_id: string;
  readonly provider_event_id: string;
  readonly occurrence_key: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly provider_start_at: number;
  readonly can_edit: number;
  readonly is_cancelled: number;
  readonly is_recurring: number;
  readonly has_kept_edit: number;
}

function loadStoredEvent(store: StoreDb, eventId: string): StoredEvent {
  const row = sqlGet<StoredEvent>(
    store.db,
    `SELECT account_id, provider_event_id, occurrence_key, calendar_events.start_at,
            calendar_events.end_at, can_edit, is_cancelled, is_recurring,
            kept.title IS NOT NULL AS has_kept_edit,
            COALESCE(json_extract(kept.provider_base, '$[2]'), calendar_events.start_at) AS provider_start_at
     FROM calendar_events LEFT JOIN local_calendar_overrides kept ON kept.event_id = id
     WHERE id = ?`,
    eventId,
  );
  if (row === undefined) throw new KnownFailure("This event is no longer in your calendar");
  return row;
}

function loadEditableEvent(store: StoreDb, eventId: string): StoredEvent {
  const event = loadStoredEvent(store, eventId);
  if (event.can_edit === 0) throw new KnownFailure("This event cannot be changed in Airdust");
  return event;
}

/** Someone else's event stays, until they cancel it. */
function loadRemovableEvent(store: StoreDb, eventId: string): StoredEvent {
  const event = loadStoredEvent(store, eventId);
  return event.is_cancelled === 1 ? event : loadEditableEvent(store, eventId);
}

function locateOccurrence(event: StoredEvent): EventKitWritePayload {
  return {
    currentCalendarId: toNativeCalendarId(event.account_id),
    providerEventId: event.provider_event_id,
    occurrenceKey: event.occurrence_key,
    occurrenceStartMs: event.provider_start_at,
    isRecurring: event.is_recurring === 1,
  };
}

function toNativeCalendarId(accountId: string): string {
  if (!accountId.startsWith(NATIVE_ACCOUNT_PREFIX)) {
    throw new KnownFailure("Choose a calendar for this event");
  }
  return accountId.slice(NATIVE_ACCOUNT_PREFIX.length);
}

function toPayload(input: CalendarEventMutationInput): EventKitWritePayload {
  return {
    title: input.title?.trim(),
    notes: input.description,
    location: input.locationName,
    startMs: input.startAt,
    endMs: input.endAt,
    isAllDay: input.isAllDay,
    reminderMinutes: input.reminderMinutes ?? undefined,
    noReminder: input.reminderMinutes === null || undefined,
    repeats: input.repeats,
  };
}

/**
 * An event gets another id when it moves, so the one saved is found by what the helper tells. Not
 * another date of its series, when the one that was saved is not read back yet.
 */
function findSavedEvent(
  store: StoreDb,
  accountId: string,
  { providerEventId = "", occurrenceKey = "" }: EventKitWriteResult,
): string | undefined {
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM calendar_events WHERE account_id = ? AND provider_event_id = ?
       AND ? IN ('', occurrence_key) ORDER BY start_at LIMIT 1`,
    accountId,
    providerEventId,
    occurrenceKey,
  )?.id;
}

function describeSaved(store: StoreDb, accountId: string, result: EventKitWriteResult): SavedEvent {
  return { eventId: findSavedEvent(store, accountId, result), icalUid: result.icalUid };
}

/** Takes out an event that Apple Calendar deleted, so that reading back does not look for it. */
function dropDeletedEvent(store: StoreDb, eventId: string): void {
  store.transaction(() => {
    rememberArrivedMeetings(store.db);
    dropAttachedItems(store.db, eventId);
    store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventId);
  });
}

function forgetLocalCopy(store: StoreDb, eventId: string): void {
  store.transaction(() => {
    store.db.prepare(`DELETE FROM local_calendar_overrides WHERE event_id = ?`).run(eventId);
    if (eventId.startsWith(LOCAL_EVENT_PREFIX)) {
      store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventId);
    }
  });
  store.bumpRevision();
}

/** What was kept with an event of Airdust itself goes along to the one Apple Calendar made. */
function moveLocalItems(store: StoreDb, eventId: string, icalUid: string | undefined): void {
  const local = sqlGet<{ readonly ical_uid: string }>(
    store.db,
    `SELECT ical_uid FROM calendar_events WHERE id = ?`,
    eventId,
  );
  if (local !== undefined && icalUid) moveAttachedItems(store.db, local.ical_uid, icalUid);
}

/**
 * Changes Apple Calendar first and then reads the result back. When Apple Calendar does not accept
 * a change nothing is kept, so what Airdust shows is always what the calendar holds.
 */
export class CalendarWriteback {
  private readonly store: StoreDb;
  private readonly readBack: ReadBack;
  private readonly execute: EventKitWriteExecutor;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(args: {
    readonly store: StoreDb;
    readonly readBack: ReadBack;
    readonly execute?: EventKitWriteExecutor | undefined;
  }) {
    this.store = args.store;
    this.readBack = args.readBack;
    this.execute =
      args.execute ??
      ((op, payload) => runEventKitCommandAsync(resolveCalendarHelperPath(), op, payload));
  }

  /**
   * Saves once earlier changes are done. `beforeSaving` runs right before it, and throws to stop
   * it.
   */
  save(input: CalendarEventMutationInput, beforeSaving?: () => void): Promise<SavedEvent> {
    return this.enqueue(() => {
      beforeSaving?.();
      return this.saveNow(input);
    });
  }

  /** Answers an invite in its own calendar, which tells the organiser. */
  answer(invite: InviteAnswer, beforeSaving: () => void): Promise<void> {
    return this.enqueue(() => {
      beforeSaving();
      return this.answerNow(invite);
    });
  }

  remove(eventId: string): Promise<void> {
    return this.enqueue(() => this.removeNow(eventId));
  }

  discardKeptEdit(eventId: string): Promise<void> {
    return this.enqueue(() => this.discardKeptEditNow(eventId));
  }

  /** Shows an event in Calendar.app, for what Airdust cannot do with it. */
  async openInCalendar(eventId: string): Promise<void> {
    const result = await this.execute(
      "open",
      locateOccurrence(loadStoredEvent(this.store, eventId)),
    );
    if (!result.ok) {
      throw toFailure(FAILURE_MESSAGES[result.error ?? ""], "Calendar did not open");
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async saveNow(input: CalendarEventMutationInput): Promise<SavedEvent> {
    const fields = mergeEventFields(this.store, input);
    const everything = {
      ...fields,
      endAt: fields.isAllDay ? Math.max(fields.startAt, fields.endAt - 1000) : fields.endAt,
      locationName: fields.locationName ?? "",
      reminderMinutes: input.reminderMinutes,
      repeats: input.repeats,
    };
    const spanNow = { fromMs: fields.startAt, toMs: fields.endAt };
    if (input.id === undefined || input.id.startsWith(LOCAL_EVENT_PREFIX)) {
      const calendar = resolveCalendarAccount(this.store, input.accountId ?? fields.accountId);
      const payload = {
        ...toPayload(everything),
        reminderMinutes: fields.reminderMinutes ?? undefined,
        calendarId: toNativeCalendarId(calendar.accountId),
      };
      const made = await this.write("create", payload, { eventId: input.id, spans: [spanNow] });
      return describeSaved(this.store, calendar.accountId, made);
    }
    const event = loadEditableEvent(this.store, input.id);
    const change = event.has_kept_edit === 1 ? everything : input;
    const saved = await this.write(
      "update",
      { ...toPayload(change), ...locateOccurrence(event) },
      { eventId: input.id, spans: [spanNow, { fromMs: event.start_at, toMs: event.end_at }] },
    );
    const savedEvent = describeSaved(this.store, event.account_id, saved);
    if (fields.startAt !== event.provider_start_at) {
      noteOwnCalendarMove(this.store, savedEvent.eventId ?? input.id);
    }
    return savedEvent;
  }

  private async answerNow({ eventId, answer, isForSeries }: InviteAnswer): Promise<void> {
    const event = loadStoredEvent(this.store, eventId);
    const payload = { ...locateOccurrence(event), answer, isForSeries };
    const result = await this.execute("answer", payload);
    await this.readBack(eventId, [{ fromMs: event.start_at, toMs: event.end_at }]);
    throwRefusal(result);
  }

  private async removeNow(eventId: string): Promise<void> {
    if (eventId.startsWith(LOCAL_EVENT_PREFIX)) {
      dropAttachedItems(this.store.db, eventId);
      forgetLocalCopy(this.store, eventId);
      return;
    }
    const event = loadRemovableEvent(this.store, eventId);
    await this.write("delete", locateOccurrence(event), {
      eventId,
      spans: [{ fromMs: event.start_at, toMs: event.end_at }],
    });
  }

  private async discardKeptEditNow(eventId: string): Promise<void> {
    const copies = sqlAll<CalendarWindow & { readonly id: string }>(
      this.store.db,
      `SELECT copy.id, COALESCE(json_extract(kept.provider_base, '$[2]'), copy.start_at) AS fromMs,
              COALESCE(json_extract(kept.provider_base, '$[3]'), copy.end_at) AS toMs
       FROM calendar_events asked
       JOIN calendar_events copy ON copy.provider_event_id = asked.provider_event_id
         AND copy.occurrence_key = asked.occurrence_key
       JOIN local_calendar_overrides kept ON kept.event_id = copy.id
       WHERE asked.id = ?`,
      eventId,
    );
    for (const copy of copies) forgetLocalCopy(this.store, copy.id);
    for (const copy of copies) await this.readBack(copy.id, [copy]);
  }

  private async write(
    op: "create" | "update" | "delete",
    payload: EventKitWritePayload,
    target: {
      readonly eventId: string | undefined;
      readonly spans: ReadonlyArray<CalendarWindow>;
    },
  ): Promise<EventKitWriteResult> {
    if (!this.store.safety.allowCalendarChanges) {
      throw new KnownFailure("Airdust is not allowed to change Apple Calendar yet");
    }
    const result = await this.execute(op, payload);
    if (result.ok && target.eventId !== undefined) {
      if (op === "create") moveLocalItems(this.store, target.eventId, result.icalUid);
      if (op === "delete") dropDeletedEvent(this.store, target.eventId);
      forgetLocalCopy(this.store, target.eventId);
    }
    await this.readBack(target.eventId, target.spans);
    throwRefusal(result);
    return result;
  }
}
