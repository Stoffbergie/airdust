import { type KeyboardEvent, useEffect, useRef } from "react";

import { findCallApp } from "@airdust/shared/calendarLinks";

import { closeCallLobby, type LobbyCall } from "../lib/callLobby.ts";
import {
  describeOthers,
  describeProblem,
  describeStart,
  listOthers,
} from "../lib/describeLobby.ts";
import { isDesktopHost, openDesktopSystemSettings, openExternalLink } from "../lib/desktopHost.ts";
import { type Clock, useClock } from "../lib/useClock.ts";
import { useLobbyEvent } from "../lib/useLobbyEvent.ts";
import { type MediaKind, useMediaInput } from "../lib/useMediaInput.ts";
import type { CalendarEventItem } from "../lib/workspaceTypes.ts";
import { CallDevicePickers } from "./CallDevicePickers.tsx";
import { CallPreview } from "./CallPreview.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ClashLine } from "./ui/clash-line.tsx";
import { CloseButton } from "./ui/close-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const APP_NAMES = { teams: "Teams", slack: "Slack" } as const;

/** Who was invited and when it starts. It keeps its place while the event is read. */
function LobbyMeeting(props: {
  readonly event: CalendarEventItem | undefined;
  readonly clock: Clock;
}) {
  const { event, clock } = props;
  if (event === undefined) return <div className="h-[38px] flex-1" />;
  const others = listOthers(event);
  const [first] = others;
  const start = describeStart(event, clock);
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

/** Says why the camera or microphone is off, or else that these choices do not go along to the call. */
function DeviceNote(props: {
  readonly joinUrl: string;
  readonly controls: Readonly<Record<MediaKind, ReturnType<typeof useMediaInput>>>;
}) {
  const { controls, joinUrl } = props;
  const kind = (["camera", "microphone"] as const).find(
    (candidate) => controls[candidate].input.problem !== undefined,
  );
  const problem = kind && controls[kind].input.problem;
  if (kind === undefined || problem === undefined) {
    const app = findCallApp(joinUrl);
    return (
      <p className="flex min-h-[34px] items-center text-[12.5px] text-ink-muted">
        {app === undefined ? "The call" : APP_NAMES[app]} uses its own settings
      </p>
    );
  }
  const retry = { label: "Try again", onClick: () => void controls[kind].turnOn() };
  const openSettings = {
    label: "Open Settings",
    onClick: () => void openDesktopSystemSettings(kind),
  };
  return (
    <ClashLine
      size="sm"
      color="var(--overlap)"
      label={describeProblem(kind, problem)}
      wayOut={problem === "blocked" && isDesktopHost() ? openSettings : retry}
    />
  );
}

/**
 * The last look before a call: how the camera and microphone come across, who was invited and when
 * it starts. Both start off and only come on with a click. Join opens the call in its own app.
 */
export function CallLobby(props: {
  readonly call: LobbyCall;
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
}) {
  const { eventId, title, joinUrl } = props.call;
  const clock = useClock(props.fixedNowMs);
  const event = useLobbyEvent(eventId);
  const camera = useMediaInput("camera");
  const microphone = useMediaInput("microphone");
  const joinRef = useRef<HTMLButtonElement>(null);
  useEffect(() => joinRef.current?.focus(), []);

  const join = () => {
    camera.turnOff();
    microphone.turnOff();
    openExternalLink(joinUrl);
    closeCallLobby();
  };
  const onKeyDown = (keyEvent: KeyboardEvent<HTMLElement>) => {
    const isFromMenu = !keyEvent.currentTarget.contains(keyEvent.target as Node);
    if (keyEvent.key !== "Escape" || keyEvent.defaultPrevented || isFromMenu) return;
    keyEvent.preventDefault();
    closeCallLobby();
  };

  return (
    <dialog
      open
      aria-label={`Before you join ${title}`}
      onKeyDown={onKeyDown}
      className="airdust-sheet-canvas airdust-backdrop-enter absolute inset-0 z-30 col-[2/-1] row-start-1 m-0 flex h-auto max-h-none w-auto max-w-none min-w-0 flex-col border-0 p-0 text-ink"
    >
      <header className="flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-4 pl-6">
        <SourceBrandIcon kind={findCallApp(joinUrl) ?? "calendar"} size={18} />
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-[650] text-ink" title={title}>
          {title}
        </h2>
        <CloseButton label="Close" onClick={closeCallLobby} />
      </header>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-[22px] overflow-y-auto px-8 pt-5 pb-9">
        <CallPreview
          camera={camera}
          microphone={microphone}
          me={event?.attendees.find((person) => person.role === "You")}
        />
        <div className="flex w-full max-w-[760px] items-center gap-3">
          <LobbyMeeting event={event} clock={clock} />
          <button
            ref={joinRef}
            type="button"
            onClick={join}
            className="airdust-press h-11 shrink-0 cursor-pointer rounded-full bg-accent px-[30px] text-[15px] font-semibold text-accent-fg hover:bg-accent-deep"
          >
            Join
          </button>
        </div>
        <div className="-mt-1.5 flex w-full max-w-[760px] flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <CallDevicePickers camera={camera} microphone={microphone} />
          <DeviceNote joinUrl={joinUrl} controls={{ camera, microphone }} />
        </div>
      </div>
    </dialog>
  );
}
