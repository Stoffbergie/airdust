import { describeOthers, describeStart, listOthers } from "../lib/describeLobby.ts";
import { useMeetingCall } from "../lib/meetingCall.ts";
import type { Clock } from "../lib/useClock.ts";
import type { LobbyEventState } from "../lib/useLobbyEvent.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

/** Who was invited and when it starts. It keeps its place while the event is read. */
export function LobbyMeeting(props: { readonly loaded: LobbyEventState; readonly clock: Clock }) {
  const { loaded, clock } = props;
  const meetingCall = useMeetingCall(loaded.event);
  if (loaded.status === "loading" || loaded.status === "none") {
    return <div className="h-[38px] flex-1" />;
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
        <span className="block truncate text-[13px] leading-[18px] text-ink-muted">{start}</span>
      </p>
    </>
  );
}
