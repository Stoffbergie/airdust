import type { CalendarEventMutationInput, MeetingAnswer } from "@airdust/contracts";

import type { StoreDb } from "../store/StoreDb.ts";
import type { SyncHealth } from "../sync/SyncHealth.ts";
import type { AppRpcHandler } from "./appModule.ts";
import type { MailEnvelopeRecord, MailFile } from "./mailReading.ts";

/** Stretch of time read from Apple Calendar in one go. */
export interface CalendarWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** What macOS lets Airdust do with the calendar, as far as the last read could tell. */
export type CalendarAccess = "unknown" | "granted" | "denied" | "not_asked";

/** What someone answered to an invite that went out by mail. */
export interface CalendarReply {
  readonly inviteUid: string;
  /** The version of the event it answers, when it says so. */
  readonly sequence: number | undefined;
  readonly answeredAt: number | undefined;
  readonly email: string;
  readonly answer: MeetingAnswer;
}

/** Reads the days of a change back from Apple Calendar, whether it was accepted or refused. */
export type ReadBack = (
  eventId: string | undefined,
  spans: ReadonlyArray<CalendarWindow>,
) => Promise<void>;

/** An event after it was saved. */
export interface SavedEvent {
  /** Which one it now is, when Apple Calendar already shows it. */
  readonly eventId?: string | undefined;
  readonly icalUid?: string | undefined;
}

/** An answer to an invite, as it goes to Apple Calendar. */
export interface InviteAnswer {
  readonly eventId: string;
  readonly answer: MeetingAnswer;
  readonly isForSeries: boolean;
}

/** What reading the calendar needs, and who is told about it. */
export interface CalendarReadingOptions {
  readonly store: StoreDb;
  readonly health: SyncHealth;
  readonly onChanged: () => void;
  readonly onPassFinished: () => void;
}

/** Keeps the store in step with the calendar until it is stopped. */
export interface CalendarReading {
  readonly permission: CalendarAccess;
  readonly isInitialImportPending: boolean;
  /** Whether the inbox has every invite the calendar has, which it does not before the first read. */
  readonly knowsInvites: boolean;
  readonly refresh: () => Promise<void>;
  /** Reads again although macOS wrote nothing, since access can change without that. */
  readonly recheckAccess: () => Promise<void>;
  /** Reads the days an event is on now and was on, in that order, so a change shows at once. */
  readonly readAfterWrite: ReadBack;
  readonly reapplyEverything: () => void;
  /** Whether the days in a window are known, so that one without events is really free. */
  readonly hasRead: (window: CalendarWindow) => boolean;
  readonly noteViewed: (window: CalendarWindow) => void;
  /** Rebuilds the invites in the inbox after calendars are switched on or off. */
  readonly refreshInvites: () => void;
  readonly stop: () => void;
}

/** Changes the calendar, one change after the other. */
export interface CalendarWriter {
  /** `beforeSaving` runs right before it, and throws to stop it. */
  readonly save: (
    input: CalendarEventMutationInput,
    beforeSaving?: () => void,
  ) => Promise<SavedEvent>;
  /** Answers an invite in its own calendar, which tells the organiser. */
  readonly answer: (invite: InviteAnswer, beforeSaving: () => void) => Promise<void>;
  readonly remove: (eventId: string) => Promise<void>;
  readonly discardKeptEdit: (eventId: string) => Promise<void>;
  /** Shows an event in the calendar app, for what Airdust cannot do with it. */
  readonly openInCalendar: (eventId: string) => Promise<void>;
}

/**
 * Everything the rest of the daemon may ask of the calendar. It is read on its own, apart from the
 * other apps on this Mac, as it is also read for the days on screen.
 */
export interface CalendarApp {
  readonly id: "calendar";
  /** The databases macOS writes to when something changes in the calendar. */
  readonly listDatabases: () => ReadonlyArray<string>;
  readonly startReading: (options: CalendarReadingOptions) => CalendarReading;
  readonly makeWriter: (options: {
    readonly store: StoreDb;
    readonly readBack: ReadBack;
  }) => CalendarWriter;
  /** Brings the invites in the inbox in line with what is stored. Says whether something changed. */
  readonly refreshInvites: (store: StoreDb, nowMs: number) => boolean;
  /** Keeps the answer that a mail brings to an invite Airdust sent. */
  readonly keepInviteReply: (
    store: StoreDb,
    mail: Pick<MailEnvelopeRecord, "accountId" | "senderEmail" | "dateReceivedMs">,
    files: ReadonlyArray<MailFile>,
  ) => void;
  /** What the window can ask of the calendar, by the name of the request. */
  readonly rpcHandlers: Readonly<Record<string, AppRpcHandler>>;
}
