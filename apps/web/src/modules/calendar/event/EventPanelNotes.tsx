import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { EventNotesField } from "../eventForm/EventNotesField.tsx";
import { toPlainNotes } from "./plainNotes.ts";
import type { EventPanelView } from "./useEventPanel.ts";

/** The notes, to type in when the event is the reader's own. */
export function EventPanelNotes(props: {
  readonly event: CalendarEventItem;
  readonly view: EventPanelView;
}) {
  const { event, view } = props;
  if (view.canChange && !event.isCancelled) {
    return <EventNotesField notes={view.form.notes} onType={(notes) => view.change({ notes })} />;
  }
  const notes = toPlainNotes(event.description);
  if (notes === "") return null;
  return (
    <FieldRow icon={<Icon name="text-lines" size="large" />}>
      <p className="px-1 py-2 text-[14px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
        {notes}
      </p>
    </FieldRow>
  );
}
