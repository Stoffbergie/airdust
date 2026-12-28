// @effect-diagnostics globalDate:off
import { useSyncExternalStore } from "react";

import type { CallPersonView, WantedPicture } from "@airdust/contracts";

import { closeCallLobby, isCallShown, type LobbyCall } from "../callLobby.ts";
import type { MediaProblem } from "../useMediaInput.ts";
import type { CallConnection, CallRequest, ShownPicture } from "./CallConnection.ts";

/** The call Airdust itself is in. */
export interface LiveCall {
  readonly lobby: LobbyCall;
  readonly request: CallRequest;
  /** `waiting` is until someone in the meeting lets this side in. */
  readonly status: "joining" | "waiting" | "joined" | "reconnecting" | "failed";
  readonly problem?: string | undefined;
  readonly joinedAtMs?: number | undefined;
  readonly people: ReadonlyArray<CallPersonView>;
  readonly pictures: ReadonlyArray<ShownPicture>;
  readonly isMicrophoneOn: boolean;
  /** Why the microphone did not come on. */
  readonly microphoneProblem?: MediaProblem | undefined;
}

/** The pauses before each new try, which a network that comes back cuts short. */
const PAUSES_MS = [0, 3000, 6000, 12_000, 24_000, 30_000, 60_000];
/** After this long nobody expects to be back in the call without asking for it. */
const TOO_LATE_AFTER_MS = 30 * 60_000;
const STEADY_AFTER_MS = 10_000;

let liveCall: LiveCall | null = null;
let connection: CallConnection | undefined;
let watched: ReadonlyArray<WantedPicture> = [];
let connectedAtMs: number | undefined;
let lostAtMs = 0;
let triesSinceLoss = 0;
let endPause: (() => void) | undefined;
/** Counts the connections, so that nobody listens to what an older one still says. */
let latestTry = 0;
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

function disconnect(): void {
  latestTry += 1;
  endPause?.();
  connection?.close();
  connection = undefined;
}

function letGo(): void {
  disconnect();
  triesSinceLoss = 0;
  connectedAtMs = undefined;
  window.removeEventListener("beforeunload", askBeforeLeaving);
}

function fail(problem: string): void {
  letGo();
  change({ status: "failed", problem, pictures: [] });
}

/** Leaves the call, or takes away what is left of one that failed. */
export function leaveCall(): void {
  const wasShown = liveCall;
  letGo();
  show(null);
  if (wasShown !== null && isCallShown(wasShown.lobby)) closeCallLobby();
}

/** The call that `ownTry` belongs to, unless it was left or connected anew meanwhile. */
function findCall(ownTry: number): LiveCall | undefined {
  return ownTry === latestTry ? (liveCall ?? undefined) : undefined;
}

/** The call starts with being let in, and with the sound: whichever comes last. */
function enter(): void {
  if (connectedAtMs === undefined) change({ status: "joining" });
  else change({ status: "joined", joinedAtMs: liveCall?.joinedAtMs ?? Date.now() });
}

function end(): void {
  if (liveCall?.status === "waiting") fail("Nobody let you in");
  else leaveCall();
}

/** Connects the call on screen. Gives back what went wrong, unless it no longer matters. */
async function connect(): Promise<string | undefined> {
  const ownTry = latestTry;
  const code = await import("./CallConnection.ts").catch(() => undefined);
  const call = findCall(ownTry);
  if (call === undefined) return undefined;
  if (code === undefined) return "Part of Airdust did not load";
  const { request, isMicrophoneOn } = call;
  connection = new code.CallConnection(
    { ...request, isMicrophoneOn },
    {
      onConnected: () => {
        connectedAtMs = Date.now();
        connection?.watch(watched);
        if (liveCall?.status !== "waiting") enter();
      },
      onPeople: (people) => change({ people }),
      onPictures: (pictures) => change({ pictures }),
      onMicrophone: (isOn, microphoneProblem) =>
        change({ isMicrophoneOn: isOn, microphoneProblem }),
      onWaiting: (isWaiting) => (isWaiting ? change({ status: "waiting" }) : enter()),
      onEnded: end,
      onLost: () => void reconnect(),
      onFailed: (problem = "Something went wrong on this side") => fail(problem),
      onRefused: () => void joinWithSoundOnly(),
    },
  );
  try {
    await connection.join();
    return undefined;
  } catch (error) {
    if (ownTry !== latestTry) return undefined;
    return error instanceof Error ? error.message : "Something went wrong";
  }
}

/** Teams may not take the lines for pictures. A call with sound is better than none. */
async function joinWithSoundOnly(): Promise<void> {
  disconnect();
  if (liveCall === null) return;
  const isComingBack = liveCall.joinedAtMs !== undefined;
  change({
    status: isComingBack ? "reconnecting" : "joining",
    request: { ...liveCall.request, isSoundOnly: true },
  });
  const problem = await connect();
  if (problem === undefined) return;
  if (isComingBack) await reconnect();
  else fail(problem);
}

/** Waits for the time given, or for the network when there is none. */
function pause(forMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = navigator.onLine ? window.setTimeout(goOnline, forMs) : undefined;
    window.addEventListener("online", goOn);
    endPause = goOn;

    function goOnline(): void {
      if (navigator.onLine) goOn();
    }

    function goOn(): void {
      window.clearTimeout(timer);
      window.removeEventListener("online", goOn);
      endPause = undefined;
      resolve();
    }
  });
}

/** Joins the same call again after the connection was lost, a few times. */
async function reconnect(): Promise<void> {
  disconnect();
  const wasSteady = connectedAtMs !== undefined && Date.now() - connectedAtMs > STEADY_AFTER_MS;
  if (wasSteady) triesSinceLoss = 0;
  if (triesSinceLoss === 0) lostAtMs = Date.now();
  connectedAtMs = undefined;
  const pauseMs = PAUSES_MS[triesSinceLoss];
  const wasEverIn = liveCall?.joinedAtMs !== undefined;
  if ((liveCall?.status === "joining" && !wasEverIn) || pauseMs === undefined) {
    fail("The connection was lost");
    return;
  }
  triesSinceLoss += 1;
  change({ status: "reconnecting", pictures: [] });
  const ownTry = latestTry;
  await pause(pauseMs);
  if (ownTry !== latestTry) return;
  if (Date.now() - lostAtMs > TOO_LATE_AFTER_MS) fail("The connection was lost");
  else if ((await connect()) !== undefined) await reconnect();
}

/** Joins a Teams meeting with the sound of Airdust itself. It leaves the call it is in first. */
export async function startCall(lobby: LobbyCall, request: CallRequest): Promise<void> {
  letGo();
  const { isMicrophoneOn } = request;
  show({ lobby, request, status: "joining", people: [], pictures: [], isMicrophoneOn });
  window.addEventListener("beforeunload", askBeforeLeaving);
  const problem = await connect();
  if (problem !== undefined) fail(problem);
}

/** Turns the microphone on or off in the call. */
export function toggleMicrophone(): void {
  if (liveCall === null) return;
  const isMicrophoneOn = !liveCall.isMicrophoneOn;
  if (connection === undefined) change({ isMicrophoneOn });
  else void connection.setMicrophone(isMicrophoneOn);
}

/** Says which pictures of others are on screen, and how large. */
export function watchCall(pictures: ReadonlyArray<WantedPicture>): void {
  watched = pictures;
  connection?.watch(pictures);
}

/** Which sounds of the call are heard right now. */
export function listSpeakingSounds(): ReadonlyArray<number> {
  return connection?.listSpeakingSounds() ?? [];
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
