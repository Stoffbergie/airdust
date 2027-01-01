import type { Clock } from "../../../ui/behaviour/useClock.ts";
import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { useEventCall } from "../../calendar/meeting/meetingCall.ts";
import { describeOthers, describeStart, listOthers } from "./describeLobby.ts";
import type { LobbyEventState } from "./useLobbyEvent.ts";

/** Who was invited and when it starts. It keeps its place while the event is read. */
export function LobbyMeeting(props: {
  readonly loaded: LobbyEventState;
  readonly clock: Clock;
  /** The account that joins, when there are more it could have been. */
  readonly joinsAs: string | undefined;
}) {
  const { loaded, clock, joinsAs } = props;
  const meetingCall = useEventCall(loaded.event);
  if (loaded.status === "loading" || loaded.status === "none") {
    return (
      <p className="flex h-[38px] min-w-0 flex-1 items-center text-[13px] text-ink-muted">
        {joinsAs !== undefined && <span className="truncate">Joining as {joinsAs}</span>}
      </p>
    );
  }
  if (loaded.status === "missing") {
    return (
      <p className="min-w-0 flex-1 text-[14px] leading-5 text-ink-muted">
        This meeting was removed from your calendar
      </p>
    );
  }
  const { event } = loaded;
  const others = listOthers(event);
  const [first] = others;
  const start = describeStart(event, clock, meetingCall);
  const people = describeOthers(others);
  return (
    <>
      {first !== undefined && (
        <AvatarBadge
          initials={first.initials}
          tint={first.tint}
          avatarUrl={first.avatarUrl}
          size="lg"
        />
      )}
      <p className="min-w-0 flex-1 text-[15px] leading-5 text-ink">
        {people !== undefined && <span className="block truncate">{people}</span>}
        <span className="flex flex-wrap text-[13px] leading-[18px] text-ink-muted">
          <span className="max-w-full truncate">{start}</span>
          {joinsAs !== undefined && (
            <span className="max-w-full break-words before:mx-1 before:content-['·']">
              as {joinsAs}
            </span>
          )}
        </span>
      </p>
    </>
  );
}
