import { Calendar, Phone } from "lucide-react";
import { type ReactNode, useContext } from "react";

import type { ChatPersonView } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { isWritableCalendar } from "../../lib/calendarEventDraft.ts";
import type { ChatHeading } from "../../lib/chatHeading.ts";
import { ChatPersonContext } from "../../lib/chatPersonContext.ts";
import { resolvePersonIdentity } from "../../lib/chatPersonIdentity.ts";
import { openDesktopCall } from "../../lib/desktopHost.ts";
import { EventFormAppContext } from "../../lib/event/eventFormApp.ts";
import { startMeetingWith } from "../../lib/event/newEvent.ts";
import type { Clock } from "../../lib/useClock.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { CopyAddress } from "../ui/copy-address.tsx";
import { describePresence, PresenceDot } from "../ui/presence-mark.tsx";
import { DetailsRow } from "./DetailsRow.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { PersonDayBar } from "./PersonDayBar.tsx";

function PersonHead(props: ReturnType<typeof resolvePersonIdentity>) {
  const { name, role, email, initials, tint, avatarUrl } = props;
  return (
    <div className="flex items-center gap-3.5">
      <AvatarBadge size="head" initials={initials} tint={tint} avatarUrl={avatarUrl} />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-[17px] leading-[22px] font-semibold wrap-break-word text-ink">{name}</p>
        {role !== undefined && (
          <p title={role} className="truncate text-[13.5px] leading-[19px] text-ink-muted">
            {role}
          </p>
        )}
        {email !== undefined && <CopyAddress email={email} />}
      </div>
    </div>
  );
}

function WideButton(props: {
  readonly icon: ReactNode;
  readonly onClick: () => void;
  readonly children: string;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="airdust-press inline-flex h-[34px] min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-soft px-3 text-[13.5px] font-semibold whitespace-nowrap text-ink hover:bg-soft-strong"
    >
      {props.icon}
      {props.children}
    </button>
  );
}

function PersonState(props: { readonly person: ChatPersonView; readonly clock: Clock }) {
  const { person, clock } = props;
  const state = describePresence(person);
  const day = person.presence === "outOfOffice" ? undefined : person.busyToday;
  if (state === undefined && person.statusText === undefined && day === undefined) return null;
  return (
    <div className="flex flex-col gap-3">
      {(state !== undefined || person.statusText !== undefined) && (
        <div className="grid grid-cols-[10px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1">
          {state !== undefined && (
            <>
              <PresenceDot presence={person.presence} />
              <p className="text-[14.5px] leading-5 font-semibold text-ink">{state}</p>
            </>
          )}
          {person.statusText !== undefined && (
            <p className="col-start-2 text-[14px] leading-5 wrap-anywhere text-ink-secondary">
              {person.statusText}
            </p>
          )}
        </div>
      )}
      {day !== undefined && <PersonDayBar busy={day} clock={clock} />}
    </div>
  );
}

function NextTogether(props: {
  readonly event: NonNullable<ChatPersonView["nextEvent"]>;
  readonly clock: Clock;
}) {
  const { event } = props;
  const { nowMs, useUtc } = props.clock;
  const { onOpenCalendarEvent } = useContext(ChatPersonContext);
  const times = `${formatClock(event.startAt, useUtc)} to ${formatClock(event.endAt, useUtc)}`;
  return (
    <DetailsSection title="Next together">
      <DetailsRow
        icon={<Calendar size={18} strokeWidth={1.6} />}
        title={<span className="truncate">{event.title}</span>}
        note={`${formatDayLabel(event.startAt, nowMs, useUtc)}, ${times}`}
        onClick={onOpenCalendarEvent && (() => onOpenCalendarEvent(event.id))}
      />
    </DetailsSection>
  );
}

/** Who a chat is with: how to reach them, whether they are free, and when you meet. */
export function PersonOverview(props: {
  readonly heading: ChatHeading;
  readonly person: ChatPersonView | null;
}) {
  const { heading, person } = props;
  const app = useContext(EventFormAppContext);
  const { role, ...look } = resolvePersonIdentity(person, {
    name: heading.name,
    initials: heading.face?.initials,
    tint: heading.face?.tint,
    avatarUrl: heading.face?.avatarUrl,
  });
  const other = person?.isSelf === false ? person : undefined;
  const { callUrl, callSignIn = "" } = other ?? {};
  const email = other?.email;
  const canPlan = app?.context.accounts.some(isWritableCalendar) === true && email !== undefined;
  return (
    <>
      <div className="flex flex-col gap-5">
        <PersonHead role={role} {...look} />
        {(callUrl !== undefined || canPlan) && (
          <div className="flex flex-wrap gap-2">
            {callUrl !== undefined && (
              <WideButton
                icon={<Phone size={15} strokeWidth={1.8} aria-hidden="true" />}
                onClick={() => void openDesktopCall(callUrl, callSignIn)}
              >
                Call
              </WideButton>
            )}
            {canPlan && (
              <WideButton
                icon={<Calendar size={15} strokeWidth={1.8} aria-hidden="true" />}
                onClick={() => {
                  const meeting = startMeetingWith({ ...look, email }, app.context);
                  app.onOpenLarge(meeting, app.onShowCalendar);
                }}
              >
                Plan a meeting
              </WideButton>
            )}
          </div>
        )}
      </div>
      {other !== undefined && app !== undefined && (
        <PersonState person={other} clock={app.context} />
      )}
      {other?.nextEvent !== undefined && app !== undefined && (
        <NextTogether event={other.nextEvent} clock={app.context} />
      )}
    </>
  );
}
