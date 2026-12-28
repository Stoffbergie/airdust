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

import { findProblem, type MediaProblem } from "../useMediaInput.ts";
import { ConnectionLines } from "./ConnectionLines.ts";
import {
  findSpeakingSounds,
  gatherAddresses,
  hasAddress,
  limitSound,
  openMicrophone,
  preferPlainOpus,
} from "./ownSound.ts";
import { addPictureLines } from "./pictureLines.ts";
import { SentPictures } from "./SentPictures.ts";

/** Short gaps mend themselves, so only a longer one counts as lost. */
const LOST_AFTER_MS = 5000;
/** Teams answers a join within seconds, or not at all. */
const START_LIMIT_MS = 30_000;
const TELL_AGAIN_AFTER_MS = 3000;

/**
 * Has the daemon write down what only the window sees of a call. The message of an error can quote
 * what Teams sent, so only its name goes along.
 */
function note(text: string, error?: unknown): void {
  const reason = error instanceof DOMException ? error.name : "";
  void callDaemonRpc("calls.note", { note: `${text} ${reason}` }).catch(() => undefined);
}

/** What was chosen before a call. */
export interface CallDeviceChoice {
  readonly isMicrophoneOn: boolean;
  readonly microphoneId: string | undefined;
  readonly isCameraOn: boolean;
  readonly cameraId: string | undefined;
  readonly speakerId: string | undefined;
}

/** How a Teams meeting is joined. */
export interface CallRequest extends CallDeviceChoice {
  readonly accountId: string;
  readonly joinUrl: string;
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
  readonly onPeople: (people: ReadonlyArray<CallPersonView>) => void;
  readonly onPictures: (pictures: ReadonlyArray<ShownPicture>) => void;
  readonly onMicrophone: (isOn: boolean, problem?: MediaProblem) => void;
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
  private readonly player = new Audio();
  private readonly streams = new Map<string, MediaStream>();
  private peer: RTCPeerConnection | undefined;
  private lines: ConnectionLines | undefined;
  private sent: SentPictures | undefined;
  private microphone: MediaStreamTrack | undefined;
  private closeStream: (() => void) | undefined;
  private microphoneOpening: Promise<void> | undefined;
  private lostTimer: number | undefined;
  private startTimer: number | undefined;
  private isMicrophoneWanted: boolean;
  private isToldMuted: boolean | undefined;
  private isWaiting = false;
  private isClosed = false;

  constructor(request: CallRequest, listener: CallListener) {
    this.request = request;
    this.isMicrophoneWanted = request.isMicrophoneOn;
    this.listener = listener;
  }

  /** Joins the meeting. Fails when Teams does not let this side in. */
  async join(): Promise<void> {
    try {
      await this.start();
    } catch (error) {
      if (error instanceof DOMException) note("could not start", error);
      throw error;
    }
  }

  private async start(): Promise<void> {
    const { accountId, joinUrl, speakerId } = this.request;
    const { callId } = this;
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
    });
    if (speakerId !== undefined) await this.player.setSinkId(speakerId).catch(() => undefined);
    if (this.isClosed) return;
    if (problem !== undefined) {
      this.fail(problem);
      return;
    }
    const peer = this.openPeer(relays);
    if (this.isMicrophoneWanted) void this.setMicrophone(true);
    await peer.setLocalDescription();
    const sdp = await gatherAddresses(peer);
    if (this.isClosed) return;
    note(hasAddress(peer, "relay") ? "ready with a relay" : "ready without a relay");
    const isMuted = this.isMuted();
    this.isToldMuted = isMuted;
    const { isMuteTold } = await callDaemonRpc<{ readonly isMuteTold: boolean }>("calls.join", {
      callId,
      sdp,
      isMuted,
    });
    this.expectSound();
    if (!isMuteTold) this.isToldMuted = !this.isMuted();
    this.tellMuted();
  }

  /** Mutes or unmutes. The microphone is only opened the first time it is turned on. */
  async setMicrophone(isOn: boolean): Promise<void> {
    this.isMicrophoneWanted = isOn;
    this.showMicrophone(isOn);
    if (this.microphone !== undefined) this.microphone.enabled = isOn;
    else if (isOn && this.peer !== undefined) {
      this.microphoneOpening ??= this.openOwnSound().finally(() => {
        this.microphoneOpening = undefined;
      });
      await this.microphoneOpening;
    }
  }

  /** Says which pictures of others are on screen. Only those are sent here. */
  watch(pictures: ReadonlyArray<WantedPicture>): void {
    void callDaemonRpc("calls.watch", { callId: this.callId, pictures }).catch(() => undefined);
  }

  /** Shows the own camera or screen to the others, or stops that when there is none. */
  async show(kind: CallPictureKind, track: MediaStreamTrack | undefined): Promise<void> {
    await this.sent?.show(kind, track);
  }

  listSpeakingSounds(): ReadonlyArray<number> {
    const { peer } = this;
    return peer === undefined ? [] : peer.getReceivers().flatMap(findSpeakingSounds);
  }

  close(): void {
    this.isClosed = true;
    window.clearTimeout(this.lostTimer);
    window.clearTimeout(this.startTimer);
    this.closeStream?.();
    this.microphone?.stop();
    this.microphone = undefined;
    this.peer?.close();
    this.peer = undefined;
    this.player.srcObject = null;
  }

  private showMicrophone(isOn: boolean, problem?: MediaProblem): void {
    this.isMicrophoneWanted = isOn;
    this.listener.onMicrophone(isOn, problem);
    this.tellMuted();
  }

  private isMuted(): boolean {
    return !this.isMicrophoneWanted || this.microphone === undefined;
  }

  /** Lets the others see that this side is muted, or no longer is, once it is in the call. */
  private tellMuted(): void {
    const isMuted = this.isMuted();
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
      note("a picture failed", error);
    }
  }

  private expectSound(): void {
    window.clearTimeout(this.startTimer);
    if (this.isClosed || this.isWaiting || this.peer?.connectionState === "connected") return;
    this.startTimer = window.setTimeout(() => this.lose("no sound came"), START_LIMIT_MS);
  }

  /** Being let in can take as long as it takes. Only after that does the sound have to come. */
  private wait(isWaiting: boolean): void {
    this.isWaiting = isWaiting;
    this.expectSound();
    this.listener.onWaiting(isWaiting);
  }

  private lose(reason: string, error?: unknown): void {
    if (this.isClosed) return;
    note(reason, error);
    this.close();
    this.listener.onLost();
  }

  private fail(problem: string | undefined): void {
    this.close();
    this.listener.onFailed(problem);
  }

  private openPeer(relays: ReadonlyArray<CallRelay>): RTCPeerConnection {
    const peer = new RTCPeerConnection({
      iceServers: relays.map(({ urls, username = "", credential = "" }) => ({
        urls: [...urls],
        username,
        credential,
      })),
      bundlePolicy: "max-bundle",
    });
    this.peer = peer;
    this.lines = new ConnectionLines(peer);
    preferPlainOpus(peer.addTransceiver("audio", { direction: "sendrecv" }));
    const ownLines = this.request.isSoundOnly === true ? {} : addPictureLines(peer);
    this.sent = new SentPictures(this.callId, this.lines, ownLines);
    peer.addEventListener("track", ({ track }) => {
      if (track.kind !== "audio") return;
      this.player.srcObject = new MediaStream([track]);
      void this.player.play().catch(() => undefined);
    });
    peer.addEventListener("connectionstatechange", () => this.follow(peer.connectionState));
    return peer;
  }

  private follow(state: RTCPeerConnectionState): void {
    window.clearTimeout(this.lostTimer);
    if (state === "connected") {
      window.clearTimeout(this.startTimer);
      note("sound connected");
      this.listener.onConnected();
    }
    if (state === "disconnected") {
      this.lostTimer = window.setTimeout(() => this.lose("sound stopped"), LOST_AFTER_MS);
    }
    if (state === "failed") {
      this.lose(`sound failed, route ${this.peer?.iceConnectionState ?? "gone"}`);
    }
  }

  private async openOwnSound(): Promise<void> {
    const track = await openMicrophone(this.request.microphoneId).catch((error: unknown) => {
      if (!this.isClosed) this.showMicrophone(false, findProblem(error));
    });
    const sender = this.peer?.getSenders()[0];
    if (track === undefined || sender === undefined) {
      track?.stop();
      return;
    }
    track.enabled = this.isMicrophoneWanted;
    this.microphone = track;
    this.tellMuted();
    track.addEventListener("ended", () => {
      this.microphone = undefined;
      this.showMicrophone(false, "missing");
    });
    await sender.replaceTrack(track);
    await limitSound(sender);
  }

  private async receive(event: CallEvent): Promise<void> {
    if (event.kind === "people") this.listener.onPeople(event.people);
    if (event.kind === "pictures") {
      await this.tryPicture(() => this.takePictures(event.pictures));
    }
    if (event.kind === "limits") {
      await this.tryPicture(() => this.sent?.limit(event.picture, event.layers));
    }
    if (event.kind === "waiting") this.wait(event.isWaiting);
    if (event.kind === "muted") await this.setMicrophone(false);
    if (event.kind === "answer") await this.lines?.takeAnswer(event.sdp);
    if (event.kind === "offer") await this.takeOffer(event.sdp);
    if (event.kind === "failed") this.fail(event.problem);
    if (event.kind === "refused") {
      this.close();
      this.listener.onRefused();
    }
    if (event.kind === "lost") this.lose("Teams cannot reach Airdust");
    if (event.kind === "ended") {
      this.close();
      this.listener.onEnded();
    }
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
