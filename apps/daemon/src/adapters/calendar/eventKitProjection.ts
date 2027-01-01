import { classifyCalendarTone } from "../../store/calendarTone.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { EventKitExportedCalendar } from "./eventKitBridge.ts";

function formatCalendarDisplayName(calendarTitle: string, sourceTitle: string | undefined): string {
  const title = calendarTitle.trim();
  const src = sourceTitle?.trim() ?? "";
  if (title.toLowerCase() === "calendar" && src.length > 0) return src;
  return title || src || "Calendar";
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
    metaJson: JSON.stringify({
      ...(cal.colorHex.startsWith("#") ? { color: cal.colorHex } : {}),
      readOnly: cal.allowsContentModifications === false,
    }),
  });
}
