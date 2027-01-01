// @effect-diagnostics globalDate:off
import { useSyncExternalStore } from "react";

import type { CallPersonView, CallPictureKind, WantedPicture } from "@airdust/contracts";

import type { SharedThing } from "../../window/desktopHost.ts";
import { type DeviceChoice, isOtherSharing, isRinging, type LiveCall } from "./callState.ts";
import type { CallConnection, CallDeviceKind, CallRequest } from "./connection/CallConnection.ts";
import { type CallSound, SILENCE } from "./connection/callSound.ts";
import { OwnPicture } from "./connection/OwnPicture.ts";
import { openCamera, openScreen } from "./connection/ownVideo.ts";
import { closeCallLobby, isCallShown, type LobbyCall, openCallLobby } from "./lobby/callLobby.ts";
import { announceDevices, findProblem } from "./lobby/useMediaInput.ts";
import { announceNewcomers } from "./newcomers.ts";

const REQUEST_KEYS = {
  Microphone: "microphoneId",
  Camera: "cameraId",
  Speaker: "speakerId",
} as const;

/** The pauses before each new try, which a network that comes back cuts short. */
const PAUSES_MS = [0, 3000, 6000, 12_000, 24_000, 30_000, 60_000];
/** After this long nobody expects to be back in the call without asking for it. */
const TOO_LATE_AFTER_MS = 30 * 60_000;
const STEADY_AFTER_MS = 10_000;

let liveCall: LiveCall | null = null;
let connection: CallConnection | undefined;
let watched: ReadonlyArray<WantedPicture> = [];
let connectedAtMs: number | undefined;
/** When this side last came in, also after the connection was lost. */
let enteredAtMs = 0;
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

const camera = new OwnPicture({
  open: () => openCamera(liveCall?.request.cameraId),
  onChange: (view) => {
    change({ camera: view });
    if (!view.isOn || view.stream !== undefined) showOwnPictures();
  },
  onDevice: (deviceId) => takeDevice("Camera", deviceId),
});

const screen = new OwnPicture({
  open: () => openScreen(liveCall?.sharedThing ?? "window"),
  onChange: (view) => {
    change({ screen: view });
    showOwnPictures();
  },
});

/** Remembers which device is used now. Its name is only known once it is. */
function takeDevice(kind: CallDeviceKind, deviceId: string | undefined): void {
  if (liveCall === null) return;
  change({ request: { ...liveCall.request, [REQUEST_KEYS[kind]]: deviceId } });
  announceDevices();
}

/** Others only see an own picture once this side is in the call. */
function showOwnPicture(kind: CallPictureKind, picture: OwnPicture): void {
  const { track } = picture;
  void connection?.show(kind, track).catch((error: unknown) => {
    const isInWords = error instanceof Error && !(error instanceof DOMException);
    picture.giveUp(track, isInWords ? error.message : undefined);
  });
}

function showOwnPictures(): void {
  if (liveCall?.status !== "joined") return;
  showOwnPicture("camera", camera);
  showOwnPicture("screen", screen);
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
  camera.turnOff();
  screen.turnOff();
  window.removeEventListener("beforeunload", askBeforeLeaving);
}

function fail(problem: string): void {
  if (liveCall === null) return;
  const request = { ...liveCall.request, isCameraOn: liveCall.camera.isOn };
  letGo();
  change({ status: "failed", problem, request, pictures: [] });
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

/** The call starts with being let in, with the sound and with whoever is called: the last of them. */
function enter(): void {
  if (connectedAtMs === undefined || liveCall === null || isRinging(liveCall)) {
    change({ status: "joining" });
    return;
  }
  enteredAtMs = Date.now();
  change({ status: "joined", joinedAtMs: liveCall.joinedAtMs ?? Date.now() });
  showOwnPictures();
}

/** Whoever is let in again may not expect that a screen is still shared. */
function stayOutside(): void {
  screen.turnOff();
  change({ status: "waiting" });
}

function end(): void {
  if (liveCall?.status === "waiting") fail("Nobody let you in");
  else leaveCall();
}

/**
 * One screen is shared at a time, so whoever starts to share takes over from this side. A choice
 * that is still being made goes on, and then takes over from them.
 */
function takePeople(people: ReadonlyArray<CallPersonView>, isRecorded: boolean): void {
  const before = new Set(liveCall?.people.filter(isOtherSharing).map(({ id }) => id));
  const isTakenOver = people.some((person) => isOtherSharing(person) && !before.has(person.id));
  if (isTakenOver && screen.track !== undefined) screen.turnOff();
  if (liveCall !== null) announceNewcomers({ ...liveCall, enteredAtMs }, people);
  change({ people, isRecorded });
  if (liveCall?.status === "joining") enter();
}

/** Connects the call on screen. Gives back what went wrong, unless it no longer matters. */
async function connect(): Promise<string | undefined> {
  const ownTry = latestTry;
  const code = await import("./connection/CallConnection.ts").catch(() => undefined);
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
      onPeople: takePeople,
      onPictures: (pictures) => change({ pictures }),
      onMicrophone: (isOn, microphoneProblem) =>
        change({ isMicrophoneOn: isOn, microphoneProblem }),
      onDevice: takeDevice,
      onWaiting: (isWaiting) => (isWaiting ? stayOutside() : enter()),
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
  camera.turnOff();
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

/**
 * Joins the same call again after the connection was lost, a few times. Hours can have passed on a
 * computer that slept, so nobody is shown again without a click. It never rings a person again by
 * itself.
 */
async function reconnect(): Promise<void> {
  disconnect();
  camera.turnOff();
  screen.turnOff();
  const wasSteady = connectedAtMs !== undefined && Date.now() - connectedAtMs > STEADY_AFTER_MS;
  if (wasSteady) triesSinceLoss = 0;
  if (triesSinceLoss === 0) lostAtMs = Date.now();
  connectedAtMs = undefined;
  const pauseMs = PAUSES_MS[triesSinceLoss];
  const wasEverIn = liveCall?.joinedAtMs !== undefined;
  const isPerson = liveCall?.request.callee !== undefined;
  const isTooEarly = liveCall?.status === "joining" && !wasEverIn;
  if (isPerson || isTooEarly || pauseMs === undefined) {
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
  const { isMicrophoneOn, isCameraOn } = request;
  const nobody = {
    isRecorded: false,
    people: [],
    pictures: [],
    camera: { isOn: false },
    screen: { isOn: false },
  };
  show({ lobby, request, status: "joining", ...nobody, isMicrophoneOn });
  if (isCameraOn) void camera.turnOn();
  window.addEventListener("beforeunload", askBeforeLeaving);
  const problem = await connect();
  if (problem !== undefined) fail(problem);
}

/** Goes back to the call that went on while something else was on screen. */
export function showCall(): void {
  if (liveCall === null) return;
  change({ nextCallee: undefined });
  openCallLobby(liveCall.lobby);
}

/** Calls someone at once. A call that is going on is not left for it, but brought up. */
export function callPerson(request: CallRequest, name: string): void {
  const lobby = { title: name, joinUrl: request.joinUrl };
  const call = liveCall;
  if (call !== null && call.status !== "failed") {
    const isSame = call.request.callee?.id === request.callee?.id;
    change({ nextCallee: isSame ? undefined : name });
    openCallLobby(call.lobby);
    return;
  }
  openCallLobby(lobby);
  void startCall(lobby, request);
}

/** Turns the microphone on or off in the call. */
export function toggleMicrophone(): void {
  if (liveCall === null) return;
  change({ latestChoice: undefined });
  const isMicrophoneOn = !liveCall.isMicrophoneOn;
  if (connection === undefined) change({ isMicrophoneOn });
  else void connection.microphone.turn(isMicrophoneOn);
}

/** Turns the camera on or off in the call. */
export function toggleCamera(): void {
  if (liveCall === null) return;
  change({ latestChoice: undefined });
  void camera.toggle();
}

async function moveTo({ kind, deviceId }: DeviceChoice): Promise<void> {
  if (kind === "Microphone") await connection?.microphone.choose(deviceId);
  else if (kind === "Speaker") await connection?.chooseSpeaker(deviceId);
  else await camera.change();
}

/** Changes to another device. The call goes on with the one it has when that one does not work. */
export async function chooseDevice({ kind, deviceId }: DeviceChoice): Promise<void> {
  if (liveCall === null) return;
  const choice = { kind, deviceId };
  const request = { ...liveCall.request, [REQUEST_KEYS[kind]]: deviceId };
  change({ request, latestChoice: choice });
  try {
    await moveTo(choice);
  } catch (error) {
    if (liveCall?.latestChoice !== choice) return;
    change({ latestChoice: { ...choice, problem: findProblem(error) } });
  }
}

/** Shares a window the person picks or the whole screen, once they are in the call. */
export function shareScreen(sharedThing: SharedThing): void {
  if (liveCall?.status !== "joined") return;
  change({ sharedThing });
  void screen.turnOn();
}

export function stopSharing(): void {
  screen.turnOff();
}

/** Says which pictures of others are on screen, and how large. */
export function watchCall(pictures: ReadonlyArray<WantedPicture>): void {
  watched = pictures;
  connection?.watch(pictures);
}

/** How loud everyone in the call is right now. */
export async function readSound(): Promise<CallSound> {
  return connection?.readSound() ?? SILENCE;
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
