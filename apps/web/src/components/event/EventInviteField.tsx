import { toFirstName } from "../../lib/event/eventPeople.ts";
import { addPerson, changeForm, removePerson } from "../../lib/event/formState.ts";
import { moveStartTo } from "../../lib/event/formTimes.ts";
import { findMailSender } from "../../lib/event/inviter.ts";
import type { EventFormView } from "../../lib/event/useEventForm.ts";
import { sayNames } from "../../lib/event/verdict.ts";
import { ClashLine } from "../ui/clash-line.tsx";
import { EventPeopleRow } from "./EventPeopleRow.tsx";
import { GoodTimes } from "./GoodTimes.tsx";
import { InviteSenderChoice } from "./InviteSenderChoice.tsx";

const WARN_COLOR = "var(--flag)";

/** Who is invited, with times that suit them, or that the calendar cannot invite who was chosen. */
export function EventInviteField(props: {
  readonly view: EventFormView;
  readonly useUtc: boolean;
}) {
  const { view, useUtc } = props;
  const { state, setState, avoid, uninvited } = view;
  if (uninvited.length > 0) {
    return (
      <div className="ml-[34px] shrink-0">
        <ClashLine
          size="sm"
          color={WARN_COLOR}
          label="This calendar can’t invite"
          name={sayNames(uninvited.map(toFirstName))}
          wayOut={{
            label: "Leave out",
            onClick: () => setState((current) => current.form.people.reduce(removePerson, current)),
          }}
        />
      </div>
    );
  }
  if (!view.canInvite) return null;
  const choices = view.inviter.mail?.choices ?? [];
  const isAllKnown =
    avoid.people.length === view.guests.length && avoid.people.every((person) => person.isKnown);
  return (
    <EventPeopleRow
      people={state.form.people}
      known={view.people}
      onAdd={(person) => setState((current) => addPerson(current, person))}
      onRemove={(person) => setState((current) => removePerson(current, person))}
    >
      <GoodTimes
        label={isAllKnown ? "Good times" : "You’re free at"}
        starts={view.goodTimes}
        chosen={state.form.times.startAt}
        todayKey={view.todayKey}
        useUtc={useUtc}
        onPick={(startAt) =>
          setState((current) =>
            changeForm(current, { times: moveStartTo(current.form.times, startAt) }),
          )
        }
      />
      {view.guests.length > 0 && view.missingChoice !== "calendar" && choices.length > 0 && (
        <InviteSenderChoice
          choices={choices}
          chosenId={findMailSender(state.form, view.inviter)}
          onChoose={(mailAccountId) =>
            setState((current) => changeForm(current, { mailAccountId }))
          }
        />
      )}
    </EventPeopleRow>
  );
}
