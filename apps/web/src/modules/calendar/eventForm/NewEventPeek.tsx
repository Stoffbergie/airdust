import { ClashLine } from "../../../ui/clash-line.tsx";
import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { ToggleSwitch } from "../../../ui/controls/toggle-switch.tsx";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { EventForm, EventFormTarget } from "./eventForm.ts";
import { EventPeekFields } from "./EventPeekFields.tsx";
import { changeForm } from "./formState.ts";
import { type EventFormContext, type EventFormView, useEventForm } from "./useEventForm.ts";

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
        <FieldRow icon={<Icon name="text-lines" size="large" />}>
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
