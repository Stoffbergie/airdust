import type { useAirdustWorkspace } from "../../../workspace/useAirdustWorkspace.ts";
import { SHOW_ALL } from "../../../workspace/useLibraryPlaces.ts";
import { toReminderTools } from "../../reminders/reminderTools.ts";
import { CalendarAgendaView } from "./CalendarAgendaView.tsx";
import { useTodoColumn } from "./calendarVisibility.ts";
import { useCalendarTasks } from "./useCalendarTasks.ts";

/** The calendar of the workspace, with its reminders in it and beside it. */
export function CalendarSection({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const tasks = useCalendarTasks({
    reminders: ws.reminders,
    tools: toReminderTools(ws),
    onShowDay: ws.setSelectedDateKey,
    onOpen: (reminderId) => ws.navigateTo("reminders", reminderId),
  });
  const isRemindersOn = ws.sources.some(({ id, state }) => id === "reminders" && state === "on");
  const todo = useTodoColumn(ws.calendarList);
  return (
    <CalendarAgendaView
      nowMs={ws.nowMs}
      useUtc={ws.snapshot?.mode === "local-fixtures"}
      todayDateKey={ws.todayDateKey}
      selectedDateKey={ws.selectedDateKey}
      events={ws.calendarEvents}
      hasFailed={ws.hasCalendarFailed}
      accounts={ws.accounts}
      viewMode={ws.calendarViewMode}
      visibility={ws.calendarVisibility}
      list={ws.calendarList}
      tasks={tasks}
      todo={isRemindersOn || ws.reminders.length > 0 ? todo : undefined}
      onOpenAllReminders={() => {
        ws.changeRemindersPlace({ list: SHOW_ALL });
        ws.setSection("reminders");
      }}
      onSelectDate={ws.setSelectedDateKey}
      onChangeViewMode={ws.setCalendarViewMode}
      canWrite={
        ws.snapshot?.allowCalendarChanges === true || ws.snapshot?.mode === "local-fixtures"
      }
      onAllowWriteback={() => ws.setSafetyMode({ allowCalendarChanges: true })}
      contacts={ws.contacts}
      allowSend={ws.snapshot?.allowSend === true}
      revision={ws.revision}
      newEventDraftId={ws.newEventDraftId}
      onOpenNewEvent={ws.openNewEvent}
      onCloseNewEvent={ws.closeNewEvent}
      onOpenEventModal={(eventId) => {
        ws.clearNewEvent();
        ws.setSelectedEventId(eventId);
        ws.setActiveModal("calendar-event");
      }}
      onOpenSearch={() => ws.setActiveModal("command-palette")}
    />
  );
}
