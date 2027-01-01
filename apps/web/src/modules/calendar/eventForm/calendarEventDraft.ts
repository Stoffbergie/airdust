import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";

/** Whether events can be added to a calendar. */
export function isWritableCalendar(account: AccountSummary): boolean {
  return account.source === "calendar" && account.enabled && account.readOnly !== true;
}
