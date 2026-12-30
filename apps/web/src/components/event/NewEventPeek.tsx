import { AlignLeft } from "lucide-react";

import type { EventForm, EventFormTarget } from "../../lib/event/eventForm.ts";
import { changeForm } from "../../lib/event/formState.ts";
import {
  type EventFormContext,
  type EventFormView,
  useEventForm,
} from "../../lib/event/useEventForm.ts";
import { ActionButton } from "../ui/action-button.tsx";
import { ClashLine } from "../ui/clash-line.tsx";
import { FieldRow } from "../ui/field-row.tsx";
import { ToggleSwitch } from "../ui/toggle-switch.tsx";
import { EventPeekFields } from "./EventPeekFields.tsx";

/** A new event that is filled in already, so that one press adds it. */
export function NewEventPeek(props: {
  readonly target: EventFormTarget;
  readonly context: EventFormContext;
  /** What the message says, for the notes. */
  readonly messageNotes: string;
  readonly onMore: (form: EventForm) => void;
  readonly onAdd: (form: EventForm, view: EventFormView) => void;
}) {
  const { context, messageNotes } = props;
  const view = useEventForm(props.target, context);
  const { form, setState } = view;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (view.canSave) props.onAdd(form, view);
      }}
    >
      <EventPeekFields
        view={view}
        context={context}
        isNew
        buttons={
          <>
            <ActionButton tone="ghost" onClick={() => props.onMore(form)}>
              More
            </ActionButton>
            <ActionButton type="submit" disabled={!view.canSave}>
              Add to calendar
            </ActionButton>
          </>
        }
      >
        <FieldRow icon={<AlignLeft size={18} strokeWidth={1.6} />}>
          <span className="px-1 text-[14px] text-ink">Message in the notes</span>
          <span className="ml-auto inline-flex">
            <ToggleSwitch
              size="sm"
              label="Message in the notes"
              checked={form.notes !== ""}
              onChange={(isOn) =>
                setState((current) => changeForm(current, { notes: isOn ? messageNotes : "" }))
              }
            />
          </span>
        </FieldRow>
        {view.missingChoice === "sender" && (
          <ClashLine
            size="sm"
            color="var(--flag)"
            label="Choose who to invite from"
            wayOut={{ label: "More", onClick: () => props.onMore(form) }}
          />
        )}
      </EventPeekFields>
    </form>
  );
}
