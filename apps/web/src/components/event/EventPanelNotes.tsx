import { AlignLeft } from "lucide-react";

import { toPlainNotes } from "../../lib/event/plainNotes.ts";
import type { EventPanelView } from "../../lib/event/useEventPanel.ts";
import type { CalendarEventItem } from "../../lib/workspaceTypes.ts";
import { FieldRow } from "../ui/field-row.tsx";
import { EventNotesField } from "./EventNotesField.tsx";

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
    <FieldRow icon={<AlignLeft size={18} strokeWidth={1.6} />}>
      <p className="px-1 py-2 text-[14px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
        {notes}
      </p>
    </FieldRow>
  );
}
