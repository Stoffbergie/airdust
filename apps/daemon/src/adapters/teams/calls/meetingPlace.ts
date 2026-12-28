import * as Schema from "effect/Schema";

/** Where a meeting is, from the link that joins it. */
export interface MeetingPlace {
  readonly threadId: string;
  /** `0` for a meeting of its own, and otherwise the post in a channel it belongs to. */
  readonly messageId: string;
  readonly tenantId: string;
  readonly organizerId: string;
}

const MEETING_PATH_RE = /\/l\/meetup-join\/([^/]+)\/([^/?]+)/i;
const readContext = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ Tid: Schema.String, Oid: Schema.String })),
);

/** Reads where a meeting is. A short link does not say, and gives nothing. */
export function readMeetingPlace(joinUrl: string): MeetingPlace | undefined {
  if (!URL.canParse(joinUrl)) return undefined;
  const { pathname, searchParams } = new URL(joinUrl);
  const [, thread = "", message = ""] = MEETING_PATH_RE.exec(pathname) ?? [];
  const context = readContext(searchParams.get("context"));
  if (thread === "" || context._tag === "None") return undefined;
  return {
    threadId: decodeURIComponent(thread),
    messageId: decodeURIComponent(message),
    tenantId: context.value.Tid,
    organizerId: context.value.Oid,
  };
}
