import type { StoreDb } from "../../store/StoreDb.ts";
import type { EventKitExportedCalendar } from "./eventKitBridge.ts";

function isTeamsMeetingUrl(rawUrl: string | undefined): boolean {
  if (rawUrl === undefined || rawUrl.length === 0) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "teams.microsoft.com" || host.endsWith(".teams.microsoft.com");
  } catch {
    return false;
  }
}

function formatCalendarDisplayName(calendarTitle: string, sourceTitle: string | undefined): string {
  const title = calendarTitle.trim();
  const src = sourceTitle?.trim() ?? "";
  if (title.toLowerCase() === "calendar" && src.length > 0) return src;
  return title || src || "Calendar";
}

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

export function upsertEventKitCalendarAccount(store: StoreDb, cal: EventKitExportedCalendar): void {
  const tone = classifyCalendarTone(cal);
  const displayName = formatCalendarDisplayName(cal.calendarTitle, cal.sourceTitle);
  store.upsertAccount({
    id: cal.accountId,
    source: "calendar",
    displayName,
    label: cal.sourceTitle || displayName,
    address: cal.calendarId,
    isPersonal: tone === "personal",
    freshness: "live",
    enabled: true,
    signatureText: "",
    metaJson: JSON.stringify({
      ...(cal.colorHex.startsWith("#") ? { color: cal.colorHex } : {}),
      readOnly: cal.allowsContentModifications === false,
    }),
  });
}
