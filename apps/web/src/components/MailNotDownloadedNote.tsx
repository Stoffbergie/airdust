import { MAIL_NOT_DOWNLOADED } from "../lib/mailNotDownloaded.ts";

/** Says that only the preview of a mail is here, and what brings the rest. */
export function MailNotDownloadedNote() {
  return <p className="text-[13px] leading-5 text-ink-muted">{MAIL_NOT_DOWNLOADED}</p>;
}
