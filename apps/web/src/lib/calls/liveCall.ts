// @effect-diagnostics globalDate:off
import { useSyncExternalStore } from "react";

import type { CallPersonView } from "@airdust/contracts";

import { closeCallLobby, isCallShown, type LobbyCall } from "../callLobby.ts";
import type { MediaProblem } from "../useMediaInput.ts";
import type { CallConnection, CallRequest } from "./CallConnection.ts";

/** The call Airdust itself is in. */
export interface LiveCall {
  readonly lobby: LobbyCall;
  readonly request: CallRequest;
  readonly status: "joining" | "joined" | "failed";
  readonly problem?: string | undefined;
  readonly joinedAtMs?: number | undefined;
  readonly people: ReadonlyArray<CallPersonView>;
  readonly speakerId?: string | undefined;
  readonly isMicrophoneOn: boolean;
  /** Why the microphone did not come on. */
  readonly microphoneProblem?: MediaProblem | undefined;
}

let liveCall: LiveCall | null = null;
let connection: CallConnection | undefined;
const listeners = new Set<() => void>();

function show(call: LiveCall | null): void {
  liveCall = call;
  for (const listener of listeners) listener();
}

function change(update: Partial<LiveCall>): void {
  if (liveCall !== null) show({ ...liveCall, ...update });
}

/** Closing or reloading the window would leave the call, so the window asks first. */
function askBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault();
}

function letGo(): void {
  connection?.close();
  connection = undefined;
  window.removeEventListener("beforeunload", askBeforeLeaving);
}

function fail(problem: string): void {
  letGo();
  change({ status: "failed", problem });
}

/** Leaves the call, or takes away what is left of one that failed. */
export function leaveCall(): void {
  const wasShown = liveCall;
  letGo();
  show(null);
  if (wasShown !== null && isCallShown(wasShown.lobby)) closeCallLobby();
}

/** Joins a Teams meeting with the sound of Airdust itself. It leaves the call it is in first. */
export async function startCall(lobby: LobbyCall, request: CallRequest): Promise<void> {
  letGo();
  const started: LiveCall = {
    lobby,
    request,
    status: "joining",
    people: [],
    isMicrophoneOn: request.isMicrophoneOn,
  };
  show(started);
  const isCurrent = () => liveCall?.request === request;
  const { CallConnection: Connection } = await import("./CallConnection.ts");
  if (!isCurrent()) return;
  const opened = new Connection(request, {
    onConnected: () => change({ status: "joined", joinedAtMs: liveCall?.joinedAtMs ?? Date.now() }),
    onPeople: (people) => change({ people }),
    onSpeaker: (speakerId) => change({ speakerId }),
    onMicrophone: (isMicrophoneOn, microphoneProblem) =>
      change({ isMicrophoneOn, microphoneProblem }),
    onEnded: leaveCall,
    onLost: () => fail("The connection was lost"),
    onFailed: () => fail("Something went wrong on this side"),
  });
  connection = opened;
  window.addEventListener("beforeunload", askBeforeLeaving);
  await opened.join().catch((error: unknown) => {
    if (connection === opened) fail(error instanceof Error ? error.message : "");
  });
}

/** Turns the microphone on or off in the call. */
export function toggleMicrophone(): void {
  if (liveCall !== null) void connection?.setMicrophone(!liveCall.isMicrophoneOn);
}

export function useLiveCall(): LiveCall | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => liveCall,
  );
}
