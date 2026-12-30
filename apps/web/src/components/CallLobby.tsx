import { useEffect, useRef, useState } from "react";

import type { AccountSummary } from "@airdust/contracts";
import { findCallApp, findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { closeCallLobby, type LobbyCall } from "../lib/callLobby.ts";
import { joinCall, findCallAccounts, needsTeamsApp } from "../lib/joinCall.ts";
import { useClock } from "../lib/useClock.ts";
import { type LobbyEventState, useLobbyEvent, useOnceRead } from "../lib/useLobbyEvent.ts";
import { useMediaInput } from "../lib/useMediaInput.ts";
import { CallAccountPicker } from "./CallAccountPicker.tsx";
import { CallDeviceNote } from "./CallDeviceNote.tsx";
import { CallDevicePickers } from "./CallDevicePickers.tsx";
import { CallPreview } from "./CallPreview.tsx";
import { LobbyMeeting } from "./LobbyMeeting.tsx";
import { CloseButton } from "./ui/close-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function resolveJoinUrl(loaded: LobbyEventState, initialUrl: string): string | undefined {
  if (loaded.status === "loading" || loaded.status === "none") return initialUrl;
  if (loaded.status === "missing" || loaded.event.isCancelled) return undefined;
  return findVideoCallUrl(loaded.event);
}

/**
 * The last look before a call: how the camera and microphone come across, who was invited and when
 * it starts. Both start off and only come on with a click.
 */
export function CallLobby(props: {
  readonly call: LobbyCall;
  readonly accounts: ReadonlyArray<AccountSummary>;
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
  const [speakerId, setSpeakerId] = useState<string>();
  const link = liveUrl ?? joinUrl;
  const { choices, meant } = findCallAccounts(link, props.accounts, event);
  const [chosen, setChosen] = useState<{ readonly id: string; readonly link: string }>();
  const account = chosen?.link === link ? choices.find(({ id }) => id === chosen.id) : meant;
  const isRead = loaded.status !== "loading";
  const isAccountMissing = account === undefined && choices.length > 0;
  const lobby = { ...props.call, title: liveTitle };
  const meeting = { lobby, link: liveUrl, event, account };
  const joinRef = useRef<HTMLButtonElement>(null);

  useEffect(() => joinRef.current?.focus(), []);
  useEffect(() => {
    const onKeyDown = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== "Escape" || keyEvent.defaultPrevented) return;
      if (document.querySelector('[role="menu"]') !== null) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      closeCallLobby();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  /** The event says whom to join as, so a Join that comes before it waits for it. */
  const join = useOnceRead(loaded, () => {
    if (isAccountMissing) return;
    joinCall(meeting, {
      isMicrophoneOn: microphone.input.status !== "off",
      microphoneId: microphone.chosenId,
      isCameraOn: camera.input.status !== "off",
      cameraId: camera.chosenId,
      speakerId,
    });
  });

  return (
    <dialog
      open
      aria-label={`Before you join ${liveTitle}`}
      className="airdust-sheet-canvas airdust-backdrop-enter absolute inset-0 z-[45] col-[2/-1] row-start-1 m-0 flex h-auto max-h-none w-auto max-w-none min-w-0 flex-col border-0 p-0 text-ink"
    >
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-2.5 border-b border-hairline pr-4 pl-6">
        <SourceBrandIcon kind={findCallApp(link) ?? "calendar"} size={18} />
        <h2 className="min-w-0 truncate text-[15px] font-[650] text-ink" title={liveTitle}>
          {liveTitle}
        </h2>
        <span className="ml-auto inline-flex shrink-0">
          <CloseButton label="Close" onClick={closeCallLobby} />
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
            disabled={liveUrl === undefined || (isRead && isAccountMissing)}
            onClick={join}
            className="airdust-press h-11 shrink-0 cursor-pointer rounded-full bg-accent px-[30px] text-[15px] font-semibold text-accent-fg hover:bg-accent-deep disabled:cursor-default disabled:opacity-40"
          >
            {!isAccountMissing && needsTeamsApp(meeting) ? "Open in Teams" : "Join"}
          </button>
        </div>
        <div className="-mt-1.5 flex w-full max-w-[760px] flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <CallDevicePickers
            camera={camera}
            microphone={microphone}
            speakerId={speakerId}
            onChooseSpeaker={setSpeakerId}
          />
          {isRead && liveUrl !== undefined && (choices.length > 1 || isAccountMissing) && (
            <CallAccountPicker
              accounts={choices}
              chosen={account}
              onChoose={(id) => setChosen({ id, link })}
            />
          )}
          <CallDeviceNote controls={{ camera, microphone }} />
        </div>
      </div>
    </dialog>
  );
}
