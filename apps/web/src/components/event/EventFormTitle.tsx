import { settleTitle, typeTitle } from "../../lib/event/formState.ts";
import type { EventFormView } from "../../lib/event/useEventForm.ts";
import { EventTitleField } from "./EventTitleField.tsx";

/** The title, which also fills in the day, the time and the people that are typed into it. */
export function EventFormTitle(props: { readonly view: EventFormView; readonly useUtc: boolean }) {
  const { state, setState, todayKey, canInvite, people } = props.view;
  const options = { todayKey, people: canInvite ? people.near : [], useUtc: props.useUtc };
  return (
    <EventTitleField
      title={state.form.title}
      ranges={state.read?.ranges ?? []}
      onType={(title) => setState((current) => typeTitle(current, title, options))}
      onSettle={() => setState(settleTitle)}
    />
  );
}
