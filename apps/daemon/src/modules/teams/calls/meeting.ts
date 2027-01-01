import * as Schema from "effect/Schema";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { asRecord, asString } from "../../../formats/jsonValue.ts";

/** Which meeting a request is about: by its place, by the code of a short link, or by both. */
export interface Meeting {
  readonly groupChat: { readonly threadId: string; readonly messageId: string | null } | null;
  readonly meetingInfo: { readonly tenantId: string; readonly organizerId: string } | null;
  readonly meetingData: {
    readonly meetingCode: string;
    readonly passcode: string | null;
    readonly meetingUrl: string;
  } | null;
}

/** What Teams calls the chat of a meeting that does not belong to a post in a channel. */
export const NO_MESSAGE = "0";
const PLACE_RE = /^\/l\/meetup-join\/([^/]+)(?:\/([^/]+))?/i;
const CODE_RE = /^\/meet\/([\da-z-]+)/i;
const readContext = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ Tid: Schema.String, Oid: Schema.String })),
);

/** Reads which meeting a link joins. Gives nothing for any other link. */
export function readMeeting(joinUrl: string): Meeting | undefined {
  if (!URL.canParse(joinUrl)) return undefined;
  const { pathname, searchParams } = new URL(joinUrl);
  const meetingCode = CODE_RE.exec(pathname)?.[1];
  if (meetingCode !== undefined) {
    const passcode = searchParams.get("p");
    const meetingData = { meetingCode, passcode, meetingUrl: joinUrl };
    return { groupChat: null, meetingInfo: null, meetingData };
  }
  const [, thread = "", message = NO_MESSAGE] = PLACE_RE.exec(pathname) ?? [];
  const context = readContext(searchParams.get("context"));
  if (thread === "" || context._tag === "None") return undefined;
  return {
    groupChat: { threadId: decodeURIComponent(thread), messageId: decodeURIComponent(message) },
    meetingInfo: { tenantId: context.value.Tid, organizerId: context.value.Oid },
    meetingData: null,
  };
}

/** Adds the place of a meeting that was looked up by its code. */
export function locateMeeting(meeting: Meeting, found: Record<string, unknown>): Meeting {
  if (meeting.groupChat !== null) return meeting;
  const chat = asRecord(asRecord(found["activeModalities"])["groupChat"]);
  const info = asRecord(found["meetingInfo"]);
  const threadId = asString(chat["threadId"]);
  const organizerId = asString(info["organizerId"]);
  if (threadId === "" || organizerId === "")
    throw new KnownFailure("Teams did not find this meeting");
  return {
    groupChat: { threadId, messageId: asString(chat["messageId"]) || NO_MESSAGE },
    meetingInfo: { tenantId: asString(info["tenantId"] ?? found["tenantId"]), organizerId },
    meetingData: meeting.meetingData,
  };
}
