import type { StoreDb } from "../../../store/StoreDb.ts";
import { isMailMeeting } from "../../calendar/store/meetingPayload.ts";
import { prepareMeetingMail } from "../calendar/mailMeeting.ts";
import type { MeetingCalendar } from "../calendar/makeCalendarEvent.ts";
import {
  buildMailRequestFromOutbox,
  type ClaimedOutboxRow,
  type NormalizedMailPayload,
  type OutboxDeliveryOutcome,
} from "../outboxPolicy.ts";

/** Writes the mail of a row, or says how it ended when there is nothing to send. */
export async function prepareMail(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar | undefined,
): Promise<{ readonly request: NormalizedMailPayload } | OutboxDeliveryOutcome> {
  if (isMailMeeting(row.kind)) return prepareMeetingMail(store, row, calendar);
  try {
    const request = buildMailRequestFromOutbox(store, row);
    return "error" in request ? { status: "failed", reason: request.error } : { request };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "error:invalid_message";
    return { status: "failed", reason };
  }
}
