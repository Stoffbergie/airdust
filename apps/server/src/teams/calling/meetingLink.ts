export interface ParsedMeetingLocator {
  readonly threadId: string;
  readonly messageId: string;
  readonly tenantId: string;
  readonly organizerId: string;
  readonly meetingType: "scheduled" | "channel";
}

/** Parses a Microsoft Teams meetup-join URL into its signaling locator fields. */
export function parseTeamsMeetingLink(rawUrl: string): ParsedMeetingLocator | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host !== "teams.microsoft.com" &&
    host !== "teams.cloud.microsoft" &&
    host !== "teams.live.com" &&
    !host.endsWith(".teams.microsoft.com")
  ) {
    return null;
  }

  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  const joinIndex = segments.findIndex((segment) => segment.toLowerCase() === "meetup-join");
  if (joinIndex < 0) return null;

  const rawThreadId = segments[joinIndex + 1];
  const rawMessageId = segments[joinIndex + 2];
  if (!rawThreadId || !rawMessageId) return null;

  let threadId: string;
  let messageId: string;
  try {
    threadId = decodeURIComponent(rawThreadId).trim();
    messageId = decodeURIComponent(rawMessageId).trim();
  } catch {
    return null;
  }
  if (!threadId.startsWith("19:")) return null;

  const contextRaw = parsed.searchParams.get("context");
  let tenantId = "";
  let organizerId = "";
  if (contextRaw) {
    try {
      const decoded = JSON.parse(contextRaw) as Record<string, unknown>;
      if (typeof decoded.Tid === "string") tenantId = decoded.Tid.trim();
      if (typeof decoded.Oid === "string") organizerId = decoded.Oid.trim();
    } catch {
      return null;
    }
  }

  if (tenantId.length === 0 || organizerId.length === 0) return null;

  return {
    threadId,
    messageId,
    tenantId,
    organizerId,
    meetingType: messageId === "0" ? "scheduled" : "channel",
  };
}
