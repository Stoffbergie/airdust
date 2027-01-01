// @effect-diagnostics globalDate:off
import type { MeetingContent, MeetingMail } from "../../calendar/store/meetingPayload.ts";

const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

type EventTimes = Pick<MeetingContent, "startAt" | "endAt" | "isAllDay">;

/** Says when it is in words, for the person whose calendar it is in. */
export function describeOwnWhen({ startAt, endAt, isAllDay }: EventTimes): string {
  const [first, last] = [DAY.format(startAt), DAY.format(isAllDay ? endAt - 1 : endAt)];
  if (isAllDay) return first === last ? first : `${first} – ${last}`;
  const start = `${first}, ${TIME.format(startAt)}`;
  return `${start} – ${first === last ? "" : `${last}, `}${TIME.format(endAt)}`;
}

/** Says the same with the time zone, because the reader can be in another one. */
function describeWhen(times: EventTimes): string {
  const when = describeOwnWhen(times);
  return times.isAllDay ? when : `${when} (${TIME.resolvedOptions().timeZone})`;
}

function describeKind({ method, isFirst }: MeetingMail): string {
  if (method === "CANCEL") return "Cancelled";
  return isFirst ? "Invitation" : "Changed";
}

/** The words of a mail about an event, for people whose mail app does not show the invite. */
export function describeMeetingMail(mail: MeetingMail): {
  readonly subject: string;
  readonly body: string;
} {
  const { content, comment } = mail;
  const facts = [content.title, describeWhen(content), content.locationName];
  const parts = [comment, facts.filter((line) => line !== "").join("\n"), content.description];
  return {
    subject: `${describeKind(mail)}: ${content.title}`,
    body: parts
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .join("\n\n"),
  };
}
