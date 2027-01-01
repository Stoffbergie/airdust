import { keepMailReply } from "../../store/MailMeetings.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { MailEnvelopeRecord, MailFile } from "../mailReading.ts";
import { readCalendarReply } from "./calendarReply.ts";

const CALENDAR_TYPES = new Set(["text/calendar", "application/ics"]);
const MAX_BYTES = 256 * 1024;

const isCalendarAttachment = ({ mimeType, filename, isDownloaded, sizeBytes }: MailFile) =>
  isDownloaded &&
  sizeBytes <= MAX_BYTES &&
  (CALENDAR_TYPES.has(mimeType.toLowerCase()) || filename.toLowerCase().endsWith(".ics"));

/** Keeps the answer that a mail brings to an invite Airdust sent. */
export function keepInviteReply(
  store: StoreDb,
  mail: Pick<MailEnvelopeRecord, "accountId" | "senderEmail" | "dateReceivedMs">,
  files: ReadonlyArray<MailFile>,
): void {
  const { accountId, senderEmail, dateReceivedMs: receivedAt } = mail;
  for (const file of files) {
    if (!isCalendarAttachment(file)) continue;
    const reply = readCalendarReply(file.read().toString("utf8"));
    if (reply === undefined) continue;
    keepMailReply(store, { accountId, senderEmail, receivedAt }, reply);
    return;
  }
}
