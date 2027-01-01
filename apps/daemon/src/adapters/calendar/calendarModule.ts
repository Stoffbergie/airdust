import type { CalendarApp } from "../calendarApp.ts";
import { listCalendarDatabases } from "./calendarDatabases.ts";
import { CALENDAR_RPC_HANDLERS } from "./calendarRpcHandlers.ts";
import { CalendarSync } from "./CalendarSync.ts";
import { CalendarWriteback } from "./calendarWriteback.ts";
import { refreshInviteInbox } from "./inviteInbox.ts";
import { keepInviteReply } from "./inviteReplies.ts";

export const calendarModule: CalendarApp = {
  id: "calendar",
  listDatabases: listCalendarDatabases,
  startReading: (options) => new CalendarSync(options),
  makeWriter: (options) => new CalendarWriteback(options),
  refreshInvites: refreshInviteInbox,
  keepInviteReply,
  rpcHandlers: CALENDAR_RPC_HANDLERS,
};
