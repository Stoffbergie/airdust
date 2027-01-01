/** An invite or a cancellation, which mail apps show with its own buttons. */
export interface CalendarPart {
  readonly method: "REQUEST" | "CANCEL";
  readonly text: string;
}

/** The part mail apps recognise an invite by, as its content type and its text. */
export function describeCalendarPart({ method, text }: CalendarPart): readonly [string, string] {
  return [`Content-Type: text/calendar; charset="UTF-8"; method=${method}`, text];
}

/** The same invite as a file, for mail apps that only look at those. */
export function toInviteFile({ text }: CalendarPart) {
  return { name: "invite.ics", mimeType: "application/ics", bytes: Buffer.from(text, "utf8") };
}
