import { AudioLines, MicOff, Minimize2 } from "lucide-react";
import { useEffect, useRef } from "react";

import type { CallPersonView } from "@airdust/contracts";
import { findCallApp } from "@airdust/shared/calendarLinks";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { closeCallLobby } from "../../lib/callLobby.ts";
import { leaveCall, type LiveCall, startCall, toggleMicrophone } from "../../lib/calls/liveCall.ts";
import { useSpeakers } from "../../lib/calls/useSpeakers.ts";
import { openInCallApp } from "../../lib/desktopHost.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { CloseButton } from "../ui/close-button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { CallButtons } from "./CallButtons.tsx";
import { CallTime } from "./CallTime.tsx";
import { DeviceProblem } from "./DeviceProblem.tsx";

const MOST_SHOWN = 24;
const WAY_OUT = "airdust-press h-[38px] cursor-pointer rounded-full px-5 text-[14px] font-semibold";

function describePerson({ isSelf, isOtherDevice, name }: CallPersonView): string {
  if (isSelf) return "You";
  return isOtherDevice ? "You, on another device" : name;
}

function PersonTile(props: { readonly person: CallPersonView; readonly isSpeaking: boolean }) {
  const { person, isSpeaking } = props;
  const { initials, tint } = buildSenderVisual(person.name);
  return (
    <li
      data-speaking={isSpeaking}
      className={`flex h-[212px] w-[240px] flex-col items-center justify-center gap-4 rounded-[22px] px-4 transition-colors duration-200 ${
        isSpeaking ? "bg-ink/[0.17]" : "bg-soft"
      }`}
    >
      <AvatarBadge initials={initials} tint={tint} avatarUrl={person.avatarUrl} size="xl" />
      <span className="flex max-w-full items-center gap-1.5 text-[14px] text-ink">
        <span className="truncate">{describePerson(person)}</span>
        {isSpeaking && <AudioLines size={15} strokeWidth={1.8} aria-label="Speaking" />}
        {person.isMuted && (
          <MicOff size={14} strokeWidth={1.8} aria-label="Muted" className="text-ink-muted" />
        )}
      </span>
    </li>
  );
}

function CallPeople({ call }: { readonly call: LiveCall }) {
  const others = call.people.filter((person) => !person.isSelf);
  const self = call.people.find((person) => person.isSelf);
  const speakerIds = useSpeakers(others);
  if (call.status === "joining") return <p className="text-[15px] text-ink-muted">Joining…</p>;
  if (call.status === "waiting") {
    return <p className="text-[15px] text-ink-muted">Waiting for someone to let you in</p>;
  }
  return (
    <ul className="flex flex-wrap items-center justify-center gap-3">
      {self !== undefined && (
        <PersonTile person={{ ...self, isMuted: !call.isMicrophoneOn }} isSpeaking={false} />
      )}
      {others.slice(0, MOST_SHOWN).map((person) => (
        <PersonTile key={person.id} person={person} isSpeaking={speakerIds.has(person.id)} />
      ))}
      {others.length > MOST_SHOWN && (
        <li className="px-4 text-[14px] text-ink-muted">and {others.length - MOST_SHOWN} more</li>
      )}
      {others.length === 0 && (
        <li className="basis-full pt-3 text-center text-[15px] text-ink-muted">
          Nobody else is here yet
        </li>
      )}
    </ul>
  );
}

/** What is left to do when Airdust itself cannot join: again, or in the Teams app. */
function FailedCall({ call }: { readonly call: LiveCall }) {
  const { lobby, request, problem, isMicrophoneOn, joinedAtMs } = call;
  return (
    <div role="alert" className="flex flex-col items-center gap-5 text-center">
      <p className="text-[15px] text-ink">
        {joinedAtMs === undefined
          ? "Airdust could not join this call"
          : "You are no longer in this call"}
        <span className="mt-1 block text-[13px] text-ink-muted">{problem}</span>
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void startCall(lobby, { ...request, isMicrophoneOn })}
          className={`${WAY_OUT} bg-accent text-accent-fg hover:bg-accent-deep`}
        >
          Join again
        </button>
        <button
          type="button"
          onClick={() => {
            leaveCall();
            openInCallApp(request.joinUrl);
          }}
          className={`${WAY_OUT} bg-soft text-ink hover:bg-soft-strong`}
        >
          Open in Teams
        </button>
      </div>
    </div>
  );
}

/** The call Airdust is in: who is there, who speaks, and the buttons to mute and leave. */
export function CallScreen({ call }: { readonly call: LiveCall }) {
  const { lobby, status, joinedAtMs } = call;
  const hasFailed = status === "failed";
  const goAway = hasFailed ? leaveCall : closeCallLobby;
  const screenRef = useRef<HTMLDialogElement>(null);
  useEffect(() => screenRef.current?.focus(), []);
  return (
    <dialog
      open
      ref={screenRef}
      tabIndex={-1}
      aria-label={lobby.title}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        goAway();
      }}
      className="airdust-sheet-canvas absolute inset-0 z-[45] col-[2/-1] row-start-1 m-0 flex h-auto max-h-none w-auto max-w-none min-w-0 flex-col border-0 p-0 text-ink outline-none"
    >
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-4 pl-6">
        <SourceBrandIcon kind={findCallApp(lobby.joinUrl) ?? "calendar"} size={18} />
        <h2 className="min-w-0 truncate text-[15px] font-[650] text-ink" title={lobby.title}>
          {lobby.title}
        </h2>
        {status === "joined" && joinedAtMs !== undefined && <CallTime sinceMs={joinedAtMs} />}
        {status === "reconnecting" && (
          <span className="text-[13px] text-ink-muted">Reconnecting…</span>
        )}
        <span className="ml-auto inline-flex shrink-0">
          {hasFailed ? (
            <CloseButton label="Close" onClick={goAway} />
          ) : (
            <IconButton label="Make small" shortcut="Esc" onClick={closeCallLobby}>
              <Minimize2 size={16} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>
          )}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto px-8 py-6">
        {hasFailed ? <FailedCall call={call} /> : <CallPeople call={call} />}
      </div>
      {!hasFailed && (
        <footer className="flex shrink-0 flex-col items-center gap-3 px-6 pb-7">
          {call.microphoneProblem !== undefined && (
            <DeviceProblem
              kind="microphone"
              problem={call.microphoneProblem}
              onTryAgain={toggleMicrophone}
            />
          )}
          <div className="flex items-center gap-2.5">
            <CallButtons call={call} />
          </div>
        </footer>
      )}
    </dialog>
  );
}
