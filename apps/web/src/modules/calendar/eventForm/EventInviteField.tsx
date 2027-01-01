import { ClashLine } from "../../../ui/clash-line.tsx";
import { toFirstName } from "../event/eventPeople.ts";
import { moveStartTo } from "../times/formTimes.ts";
import { GoodTimes } from "../times/GoodTimes.tsx";
import { sayNames } from "../times/verdict.ts";
import { EventPeopleRow } from "./EventPeopleRow.tsx";
import { addPerson, changeForm, removePerson } from "./formState.ts";
import { findMailSender } from "./inviter.ts";
import { InviteSenderChoice } from "./InviteSenderChoice.tsx";
import type { EventFormView } from "./useEventForm.ts";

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
