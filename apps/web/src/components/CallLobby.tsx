import { useEffect, useRef } from "react";

import { findCallApp, findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { closeCallLobby, type LobbyCall } from "../lib/callLobby.ts";
import {
  describeOthers,
  describeProblem,
  describeStart,
  listOthers,
} from "../lib/describeLobby.ts";
import { isDesktopHost, openDesktopSystemSettings, openExternalLink } from "../lib/desktopHost.ts";
import { stopTestTone } from "../lib/playTestTone.ts";
import { type Clock, useClock } from "../lib/useClock.ts";
import { type LobbyEventState, useLobbyEvent } from "../lib/useLobbyEvent.ts";
import { type MediaKind, useMediaInput } from "../lib/useMediaInput.ts";
import { CallDevicePickers } from "./CallDevicePickers.tsx";
import { CallPreview } from "./CallPreview.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ClashLine } from "./ui/clash-line.tsx";
import { CloseButton } from "./ui/close-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const APP_NAMES = { teams: "Teams", slack: "Slack" } as const;

/** Who was invited and when it starts. It keeps its place while the event is read. */
function LobbyMeeting(props: { readonly loaded: LobbyEventState; readonly clock: Clock }) {
  const { loaded, clock } = props;
  if (loaded.status === "loading") return <div className="h-[38px] flex-1" />;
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
  readonly joinUrl: string | undefined;
  readonly controls: Readonly<Record<MediaKind, ReturnType<typeof useMediaInput>>>;
}) {
  const { controls, joinUrl } = props;
  const failed = (["camera", "microphone"] as const).flatMap((kind) => {
    const problem = controls[kind].input.problem;
    return problem === undefined ? [] : [{ kind, problem }];
  });
  if (failed.length === 0) {
    const app = joinUrl === undefined ? undefined : findCallApp(joinUrl);
    return (
      <p className="flex min-h-[34px] items-center text-[12.5px] text-ink-muted">
        {app === undefined ? "The call" : APP_NAMES[app]} uses its own settings
      </p>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      {failed.map(({ kind, problem }) => {
        const isDesktopBlocked = problem === "blocked" && isDesktopHost();
        return (
          <ClashLine
            key={kind}
            size="sm"
            color="var(--overlap)"
            label={describeProblem(kind, problem)}
            detail={isDesktopBlocked ? "Reopen Airdust after allowing it" : undefined}
            wayOut={
              isDesktopBlocked
                ? { label: "Open Settings", onClick: () => void openDesktopSystemSettings(kind) }
                : { label: "Try again", onClick: () => void controls[kind].turnOn() }
            }
          />
        );
      })}
    </div>
  );
}

function resolveJoinUrl(loaded: LobbyEventState, initialUrl: string): string | undefined {
  if (loaded.status === "loading") return initialUrl;
  if (loaded.status === "missing" || loaded.event.isCancelled) return undefined;
  return findVideoCallUrl(loaded.event);
}

/**
 * The last look before a call: how the camera and microphone come across, who was invited and when
 * it starts. Both start off and only come on with a click. Join opens the call in its own app.
 */
export function CallLobby(props: {
  readonly call: LobbyCall;
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
  readonly revision: number;
}) {
  const { eventId, title, joinUrl } = props.call;
  const clock = useClock(props.fixedNowMs);
  const loaded = useLobbyEvent(eventId, props.revision);
  const event = loaded.event;
  const liveTitle = event?.title ?? title;
  const liveUrl = resolveJoinUrl(loaded, joinUrl);
  const camera = useMediaInput("camera");
  const microphone = useMediaInput("microphone");
  const joinRef = useRef<HTMLButtonElement>(null);

  useEffect(() => joinRef.current?.focus(), []);
  useEffect(() => {
    const onKeyDown = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== "Escape" || keyEvent.defaultPrevented) return;
      if (document.querySelector('[role="menu"]') !== null) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      stopTestTone();
      closeCallLobby();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const join = () => {
    if (liveUrl === undefined) return;
    stopTestTone();
    camera.turnOff();
    microphone.turnOff();
    openExternalLink(liveUrl);
    closeCallLobby();
  };

  return (
    <dialog
      open
      aria-label={`Before you join ${liveTitle}`}
      className="airdust-sheet-canvas airdust-backdrop-enter absolute inset-0 z-[45] col-[2/-1] row-start-1 m-0 flex h-auto max-h-none w-auto max-w-none min-w-0 flex-col border-0 p-0 text-ink"
    >
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-4 pl-6">
        <SourceBrandIcon kind={findCallApp(liveUrl ?? joinUrl) ?? "calendar"} size={18} />
        <h2 className="min-w-0 truncate text-[15px] font-[650] text-ink" title={liveTitle}>
          {liveTitle}
        </h2>
        <span className="ml-auto inline-flex shrink-0">
          <CloseButton
            label="Close"
            onClick={() => {
              stopTestTone();
              closeCallLobby();
            }}
          />
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-[22px] overflow-y-auto px-8 pt-5 pb-9">
        <CallPreview
          camera={camera}
          microphone={microphone}
          me={event?.attendees.find((person) => person.role === "You")}
        />
        <div className="flex w-full max-w-[760px] items-center gap-3">
          <LobbyMeeting loaded={loaded} clock={clock} />
          <button
            ref={joinRef}
            type="button"
            disabled={liveUrl === undefined}
            onClick={join}
            className="airdust-press h-11 shrink-0 cursor-pointer rounded-full bg-accent px-[30px] text-[15px] font-semibold text-accent-fg hover:bg-accent-deep disabled:cursor-default disabled:opacity-40"
          >
            Join
          </button>
        </div>
        <div className="-mt-1.5 flex w-full max-w-[760px] flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <CallDevicePickers camera={camera} microphone={microphone} />
          <DeviceNote joinUrl={liveUrl} controls={{ camera, microphone }} />
        </div>
      </div>
    </dialog>
  );
}
