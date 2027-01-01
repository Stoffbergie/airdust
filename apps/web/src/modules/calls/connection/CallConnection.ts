// @effect-diagnostics cryptoRandomUUID:off
import { callDaemonRpc, openCallStream } from "@airdust/client-runtime/daemonClient";
import type {
  CallEvent,
  CallPersonView,
  CallPicture,
  CallPictureKind,
  CallRelay,
  WantedPicture,
} from "@airdust/contracts";

import { isSomeoneElse } from "../callState.ts";
import type { MediaProblem } from "../lobby/useMediaInput.ts";
import { noteCall } from "../noteCall.ts";
import { type CallSound, readCallSound, SILENCE } from "./callSound.ts";
import { ConnectionLines } from "./ConnectionLines.ts";
import { createPeer } from "./createPeer.ts";
import { Microphone } from "./Microphone.ts";
import { OthersSound } from "./OthersSound.ts";
import { gatherAddresses, hasAddress, preferPlainOpus } from "./ownSound.ts";
import { addPictureLines } from "./pictureLines.ts";
import { SentPictures } from "./SentPictures.ts";

/** Short gaps mend themselves, so only a longer one counts as lost. */
const LOST_AFTER_MS = 5000;
/** Teams answers a join within seconds, or not at all. */
const START_LIMIT_MS = 30_000;
/** Someone who is called gets longer. The daemon gives up on them before this. */
const RING_LIMIT_MS = 100_000;
const TELL_AGAIN_AFTER_MS = 3000;

export type CallDeviceKind = "Microphone" | "Camera" | "Speaker";

/** What was chosen before a call. */
export interface CallDeviceChoice {
  readonly isMicrophoneOn: boolean;
  readonly microphoneId: string | undefined;
  readonly isCameraOn: boolean;
  readonly cameraId: string | undefined;
  readonly speakerId: string | undefined;
}

/** Someone who is called. */
export interface Callee {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl?: string | undefined;
}

/** How a Teams meeting is joined, or a person called. */
export interface CallRequest extends CallDeviceChoice {
  readonly accountId: string;
  /** What Teams itself opens this call with. */
  readonly joinUrl: string;
  /** Rung when the call starts. A meeting has nobody to ring. */
  readonly callee?: Callee;
  /** Teams did not take the lines for pictures in this call. */
  readonly isSoundOnly?: boolean;
}

/** A camera or shared screen of someone else, as it comes in. */
export interface ShownPicture extends Pick<CallPicture, "personId" | "kind"> {
  readonly stream: MediaStream;
}

/** What a call starts with, or why Airdust may not make it, which trying again does not change. */
interface PreparedCall {
  readonly relays: ReadonlyArray<CallRelay>;
  readonly problem?: string;
}

/** What happens in a call, for the screen that shows it. */
export interface CallListener {
  readonly onConnected: () => void;
  readonly onPeople: (people: ReadonlyArray<CallPersonView>, isRecorded: boolean) => void;
  readonly onPictures: (pictures: ReadonlyArray<ShownPicture>) => void;
  readonly onMicrophone: (isOn: boolean, problem?: MediaProblem) => void;
  /** Which device is used now, or none when it is the usual one. */
  readonly onDevice: (kind: CallDeviceKind, deviceId: string | undefined) => void;
  readonly onWaiting: (isWaiting: boolean) => void;
  readonly onEnded: () => void;
  readonly onLost: () => void;
  /** This side cannot go on, while the meeting does. */
  readonly onFailed: (problem?: string) => void;
  /** Teams does not take a connection with pictures. */
  readonly onRefused: () => void;
}

/**
 * The sound of one call. Everything it opens is closed by `close`, and nothing of it exists before
 * or after a call.
 */
export class CallConnection {
  private readonly callId = crypto.randomUUID();
  private readonly request: CallRequest;
  private readonly listener: CallListener;
  private readonly others: OthersSound;
  /** The own microphone. */
  readonly microphone: Microphone;
  private readonly streams = new Map<string, MediaStream>();
  private peer: RTCPeerConnection | undefined;
  private lines: ConnectionLines | undefined;
  private sent: SentPictures | undefined;
  private closeStream: (() => void) | undefined;
  private lostTimer: number | undefined;
  private startTimer: number | undefined;
  private isToldMuted: boolean | undefined;
  private isWaiting = false;
  /** Whether someone who is called has not come yet. */
  private isRinging: boolean;
  /** Teams can tell who is in the call before there is a connection. */
  private hasViewers = true;
  private isClosed = false;

  constructor(request: CallRequest, listener: CallListener) {
    this.request = request;
    this.isRinging = request.callee !== undefined;
    this.listener = listener;
    const { isMicrophoneOn, microphoneId } = request;
    this.microphone = new Microphone(isMicrophoneOn, microphoneId, {
      onChange: (isOn, problem) => {
        listener.onMicrophone(isOn, problem);
        this.tellMuted();
      },
      onDevice: (id) => listener.onDevice("Microphone", id),
    });
    this.others = new OthersSound((id) => {
      if (!this.isClosed) listener.onDevice("Speaker", id);
    });
  }

  /** Joins the meeting. Fails when Teams does not let this side in. */
  async join(): Promise<void> {
    try {
      await this.start();
    } catch (error) {
      if (error instanceof DOMException) noteCall("could not start", error);
      throw error;
    }
  }

  private async start(): Promise<void> {
    const { accountId, joinUrl, callee, speakerId } = this.request;
    const { callId } = this;
    if (speakerId !== undefined) void this.others.choose(speakerId).catch(() => undefined);
    const stream = openCallStream(
      callId,
      (event) =>
        void this.receive(event as CallEvent).catch((error: unknown) => {
          this.lose("could not follow Teams", error);
        }),
      () => this.lose("lost the daemon"),
    );
    this.closeStream = stream.close;
    await stream.opened;
    const { relays, problem } = await callDaemonRpc<PreparedCall>("calls.prepare", {
      callId,
      accountId,
      joinUrl,
      ...(callee && { callee: { id: callee.id, displayName: callee.displayName } }),
    });
    if (this.isClosed) return;
    if (problem !== undefined) {
      this.finish(() => this.listener.onFailed(problem));
      return;
    }
    const peer = this.openPeer(relays);
    const [soundSender] = peer.getSenders();
    if (soundSender !== undefined) void this.microphone.attach(soundSender);
    await peer.setLocalDescription();
    const sdp = await gatherAddresses(peer);
    if (this.isClosed) return;
    noteCall(hasAddress(peer, "relay") ? "ready with a relay" : "ready without a relay");
    const { isMuted } = this.microphone;
    this.isToldMuted = isMuted;
    const { isMuteTold } = await callDaemonRpc<{ readonly isMuteTold: boolean }>("calls.join", {
      callId,
      sdp,
      isMuted,
    });
    this.expectSound();
    if (!isMuteTold) this.isToldMuted = !this.microphone.isMuted;
    this.tellMuted();
  }

  /** Says which pictures of others are on screen. Only those are sent here. */
  watch(pictures: ReadonlyArray<WantedPicture>): void {
    void callDaemonRpc("calls.watch", { callId: this.callId, pictures }).catch(() => undefined);
  }

  /** Shows the own camera or screen to the others, or stops that when there is none. */
  async show(kind: CallPictureKind, track: MediaStreamTrack | undefined): Promise<void> {
    await this.sent?.show(kind, track);
  }

  async chooseSpeaker(speakerId: string): Promise<void> {
    await this.others.choose(speakerId);
  }

  async readSound(): Promise<CallSound> {
    return this.peer === undefined ? SILENCE : readCallSound(this.peer);
  }

  close(): void {
    this.isClosed = true;
    window.clearTimeout(this.lostTimer);
    window.clearTimeout(this.startTimer);
    this.closeStream?.();
    this.microphone.close();
    this.peer?.close();
    this.peer = undefined;
    this.others.close();
  }

  /** Lets the others see that this side is muted, or no longer is, once it is in the call. */
  private tellMuted(): void {
    const { isMuted } = this.microphone;
    if (this.isClosed || this.isToldMuted === undefined || this.isToldMuted === isMuted) return;
    this.isToldMuted = isMuted;
    const { callId } = this;
    void callDaemonRpc("calls.mute", { callId, isMuted }).catch(() => {
      if (this.isToldMuted === isMuted) this.isToldMuted = !isMuted;
      window.setTimeout(() => this.tellMuted(), TELL_AGAIN_AFTER_MS);
    });
  }

  /** Something wrong with a picture costs that picture, and never the call. */
  private async tryPicture(step: () => Promise<void> | undefined): Promise<void> {
    try {
      await step();
    } catch (error) {
      noteCall("a picture failed", error);
    }
  }

  private expectSound(): void {
    window.clearTimeout(this.startTimer);
    if (this.isClosed || this.isWaiting || this.peer?.connectionState === "connected") return;
    const limitMs = this.isRinging ? RING_LIMIT_MS : START_LIMIT_MS;
    this.startTimer = window.setTimeout(() => this.lose("no sound came"), limitMs);
  }

  /** Once someone who is called has come, their sound has to come as fast as in a meeting. */
  private noteAnswer(people: ReadonlyArray<CallPersonView>): void {
    if (!this.isRinging || !people.some(isSomeoneElse)) return;
    this.isRinging = false;
    this.expectSound();
  }

  /** Being let in can take as long as it takes. Only after that does the sound have to come. */
  private wait(isWaiting: boolean): void {
    this.isWaiting = isWaiting;
    this.expectSound();
    this.listener.onWaiting(isWaiting);
  }

  private lose(reason: string, error?: unknown): void {
    if (this.isClosed) return;
    noteCall(reason, error);
    this.close();
    this.listener.onLost();
  }

  private finish(tell: () => void): void {
    this.close();
    tell();
  }

  private openPeer(relays: ReadonlyArray<CallRelay>): RTCPeerConnection {
    const peer = createPeer(relays);
    this.peer = peer;
    this.lines = new ConnectionLines(peer);
    preferPlainOpus(peer.addTransceiver("audio", { direction: "sendrecv" }));
    const ownLines = this.request.isSoundOnly === true ? {} : addPictureLines(peer);
    this.sent = new SentPictures(this.callId, this.lines, {
      ownLines,
      hasViewers: this.hasViewers,
    });
    peer.addEventListener("track", ({ track }) => {
      if (track.kind !== "audio") return;
      void this.others.play(track);
    });
    peer.addEventListener("connectionstatechange", () => this.follow(peer.connectionState));
    return peer;
  }

  private follow(state: RTCPeerConnectionState): void {
    window.clearTimeout(this.lostTimer);
    if (state === "connected") {
      window.clearTimeout(this.startTimer);
      noteCall("sound connected");
      this.listener.onConnected();
    }
    if (state === "disconnected") {
      this.lostTimer = window.setTimeout(() => this.lose("sound stopped"), LOST_AFTER_MS);
    }
    if (state === "failed") {
      this.lose(`sound failed, route ${this.peer?.iceConnectionState ?? "gone"}`);
    }
  }

  private async receive(event: CallEvent): Promise<void> {
    if (event.kind === "people") {
      this.noteAnswer(event.people);
      this.listener.onPeople(event.people, event.isRecorded);
      this.hasViewers = event.hasViewers;
      await this.tryPicture(() => this.sent?.sendTo(event.hasViewers));
    }
    if (event.kind === "pictures") {
      await this.tryPicture(() => this.takePictures(event.pictures));
    }
    if (event.kind === "limits") {
      await this.tryPicture(() => this.sent?.limit(event.picture, event.layers));
    }
    if (event.kind === "waiting") this.wait(event.isWaiting);
    if (event.kind === "muted") await this.microphone.turn(false);
    if (event.kind === "answer") await this.lines?.takeAnswer(event.sdp);
    if (event.kind === "offer") await this.takeOffer(event.sdp);
    if (event.kind === "failed") this.finish(() => this.listener.onFailed(event.problem));
    if (event.kind === "refused") this.finish(this.listener.onRefused);
    if (event.kind === "lost") this.lose("Teams cannot reach Airdust");
    if (event.kind === "ended") this.finish(this.listener.onEnded);
  }

  private findStreams(pictures: ReadonlyArray<CallPicture>): ReadonlyArray<ShownPicture> {
    return pictures.flatMap(({ personId, kind, mid, isSent }) => {
      if (!isSent) return [];
      const line = this.peer?.getTransceivers().find((transceiver) => transceiver.mid === mid);
      if (line === undefined) return [];
      const stream = this.streams.get(mid) ?? new MediaStream([line.receiver.track]);
      this.streams.set(mid, stream);
      return [{ personId, kind, stream }];
    });
  }

  private async takePictures(pictures: ReadonlyArray<CallPicture>): Promise<void> {
    this.listener.onPictures(this.findStreams(pictures));
    await this.lines?.use(
      "in",
      pictures.map(({ mid }) => mid),
    );
  }

  private async takeOffer(sdp: string): Promise<void> {
    const { peer, callId } = this;
    if (peer === undefined) return;
    await this.lines?.takeOffer(sdp, async () => {
      await callDaemonRpc("calls.answer", { callId, sdp: await gatherAddresses(peer) });
    });
    await this.tryPicture(() => this.lines?.rest());
  }
}
