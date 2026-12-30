import { ChevronDown } from "lucide-react";

import type { MailCalendarView } from "@airdust/contracts";

import { toFirstName } from "../../lib/event/eventPeople.ts";
import { addPerson, changeForm, removePerson } from "../../lib/event/formState.ts";
import { moveStartTo } from "../../lib/event/formTimes.ts";
import { findMailSender } from "../../lib/event/inviter.ts";
import type { EventFormView } from "../../lib/event/useEventForm.ts";
import { sayNames } from "../../lib/event/verdict.ts";
import { ClashLine } from "../ui/clash-line.tsx";
import { PopMenu } from "../ui/pop-menu.tsx";
import { EventPeopleRow } from "./EventPeopleRow.tsx";
import { GoodTimes } from "./GoodTimes.tsx";

const WARN_COLOR = "var(--flag)";

/** From which address the invites are mailed, where the calendar has none of its own. */
function SenderChoice(props: {
  readonly choices: MailCalendarView["choices"];
  readonly chosenId: string | undefined;
  readonly onChoose: (mailAccountId: string) => void;
}) {
  const { choices, chosenId } = props;
  const chosen = choices.find(({ mailAccountId }) => mailAccountId === chosenId);
  return (
    <span className="flex basis-full">
      <PopMenu
        label="Invite from"
        align="start"
        trigger={
          <button
            type="button"
            className={`inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-[10px] text-[13.5px] ${chosen === undefined ? "bg-soft px-2.5 text-ink hover:bg-ink/10" : "px-1 text-ink-muted hover:text-ink aria-expanded:text-ink"}`}
          >
            <span className="truncate">
              {chosen === undefined ? "Choose who to invite from" : `Invite from ${chosen.address}`}
            </span>
            <ChevronDown size={14} className="shrink-0" aria-hidden="true" />
          </button>
        }
        items={choices.map(({ mailAccountId, address }) => ({
          type: "item" as const,
          id: mailAccountId,
          label: address,
          isChosen: mailAccountId === chosenId,
          onSelect: () => props.onChoose(mailAccountId),
        }))}
      />
    </span>
  );
}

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
      {view.guests.length > 0 && choices.length > 0 && (
        <SenderChoice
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
