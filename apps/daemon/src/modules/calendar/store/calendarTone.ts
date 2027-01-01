function isTeamsMeetingUrl(rawUrl: string | undefined): boolean {
  if (rawUrl === undefined || rawUrl.length === 0) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "teams.microsoft.com" || host.endsWith(".teams.microsoft.com");
  } catch {
    return false;
  }
}

/** Whether a calendar is for work, personal, or what Teams put there. */
export function classifyCalendarTone(fields: {
  readonly accountId: string;
  readonly calendarId: string;
  readonly calendarTitle: string;
  readonly sourceTitle?: string | undefined;
  readonly sourceType?: string | undefined;
  readonly url?: string | undefined;
}): "personal" | "work" | "teams" {
  const hay =
    `${fields.sourceTitle ?? ""} ${fields.accountId} ${fields.calendarId} ${fields.calendarTitle}`.toLowerCase();
  if (hay.includes("teams") || isTeamsMeetingUrl(fields.url)) return "teams";
  if (
    fields.sourceType === "local" ||
    fields.sourceType === "birthdays" ||
    fields.sourceType === "mobileme" ||
    hay.includes("icloud") ||
    hay.includes("personal") ||
    hay.includes("home") ||
    hay.includes("family") ||
    hay.includes("birthday")
  ) {
    return "personal";
  }
  return "work";
}
