import { Minimize2 } from "lucide-react";
import { useEffect, useRef } from "react";

import { findCallApp } from "@airdust/shared/calendarLinks";

import { closeCallLobby } from "../../lib/callLobby.ts";
import type { LiveCall } from "../../lib/calls/callState.ts";
import { leaveCall, startCall } from "../../lib/calls/liveCall.ts";
import { useEscapeFrom } from "../../lib/calls/useEscapeFrom.ts";
import { openInCallApp } from "../../lib/desktopHost.ts";
import { CloseButton } from "../ui/close-button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { CallButtons } from "./CallButtons.tsx";
import { CallDeviceMenu } from "./CallDeviceMenu.tsx";
import { CallProblems } from "./CallProblems.tsx";
import { CallStage } from "./CallStage.tsx";
import { CallTime } from "./CallTime.tsx";

const WAY_OUT = "airdust-press h-[38px] cursor-pointer rounded-full px-5 text-[14px] font-semibold";

function describeFailure({ request, joinedAtMs }: LiveCall): string {
  const isPerson = request.callee !== undefined;
  if (joinedAtMs !== undefined) return "You are no longer in this call";
  return isPerson ? "The call did not go through" : "Airdust could not join this call";
}

/** What is left to do when Airdust itself cannot join: again, or in the Teams app. */
function FailedCall({ call }: { readonly call: LiveCall }) {
  const { lobby, request, problem, isMicrophoneOn } = call;
  const isPerson = request.callee !== undefined;
  return (
    <div role="alert" className="flex flex-col items-center gap-5 text-center">
      <p className="text-[15px] text-ink">
        {describeFailure(call)}
        <span className="mt-1 block text-[13px] text-ink-muted">{problem}</span>
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void startCall(lobby, { ...request, isMicrophoneOn })}
          className={`${WAY_OUT} bg-accent text-accent-fg hover:bg-accent-deep`}
        >
          {isPerson ? "Call again" : "Join again"}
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
  useEscapeFrom(screenRef, goAway);
  return (
    <dialog
      open
      ref={screenRef}
      tabIndex={-1}
      aria-label={lobby.title}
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
        <span className="ml-auto inline-flex shrink-0 gap-1">
          {hasFailed ? (
            <CloseButton label="Close" onClick={goAway} />
          ) : (
            <>
              <CallDeviceMenu call={call} />
              <IconButton label="Make small" shortcut="Esc" onClick={closeCallLobby}>
                <Minimize2 size={16} strokeWidth={1.8} aria-hidden="true" />
              </IconButton>
            </>
          )}
        </span>
      </header>
      {hasFailed ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 py-6">
          <FailedCall call={call} />
        </div>
      ) : (
        <CallStage call={call} />
      )}
      {!hasFailed && (
        <footer className="flex shrink-0 flex-col items-center gap-3 px-6 pb-7">
          <CallProblems call={call} />
          <div className="flex items-center gap-2.5">
            <CallButtons call={call} />
          </div>
        </footer>
      )}
    </dialog>
  );
}
