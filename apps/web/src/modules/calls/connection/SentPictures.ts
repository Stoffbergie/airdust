import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CallPictureKind, CallPictureLayer, ShowPictureInput } from "@airdust/contracts";

import { noteCall } from "../noteCall.ts";
import type { ConnectionLines } from "./ConnectionLines.ts";
import { FIRST_LAYERS, limitPicture } from "./ownVideo.ts";

interface Told {
  readonly key: string;
  readonly answer: Promise<void>;
}

export type OwnLines = Partial<Record<CallPictureKind, RTCRtpTransceiver>>;

/** The own camera and screen on their way to the others, over one connection. */
export class SentPictures {
  private readonly callId: string;
  private readonly lines: ConnectionLines;
  private readonly ownLines: OwnLines;
  private readonly layers = new Map<CallPictureKind, ReadonlyArray<CallPictureLayer>>();
  private readonly shown = new Map<CallPictureKind, MediaStreamTrack | undefined>();
  /** What Teams was last told is on, with the size of a camera. */
  private readonly told = new Map<CallPictureKind, Told>();
  private hasViewers: boolean;

  constructor(
    callId: string,
    lines: ConnectionLines,
    { ownLines, hasViewers }: { readonly ownLines: OwnLines; readonly hasViewers: boolean },
  ) {
    this.callId = callId;
    this.lines = lines;
    this.ownLines = ownLines;
    this.hasViewers = hasViewers;
    lines.limitPictures = () =>
      this.limitAll().catch((error: unknown) => noteCall("a picture was not limited", error));
  }

  /**
   * Shows the own camera or screen to the others, or stops that when there is none. Fails when
   * Teams does not take it, so that nobody sees themselves in a picture that the others do not
   * get.
   */
  async show(kind: CallPictureKind, track: MediaStreamTrack | undefined): Promise<void> {
    if (this.shown.get(kind) === track) return;
    this.shown.set(kind, track);
    await this.send(kind, track);
    const latest = this.shown.get(kind);
    if (latest === undefined) {
      if (this.told.delete(kind)) await this.tell({ kind, isOn: false });
      return;
    }
    const { width = 0, height = 0 } = latest.getSettings();
    const news = kind === "camera" ? { size: { width, height } } : {};
    const key = JSON.stringify(news);
    const told = this.told.get(kind);
    if (told?.key === key) {
      await told.answer;
      return;
    }
    const answer = this.tell({ kind, isOn: true, ...news });
    this.told.set(kind, { key, answer });
    await answer;
  }

  /** Makes a picture only in the sizes that somebody watches. */
  async limit(kind: CallPictureKind, layers: ReadonlyArray<CallPictureLayer>): Promise<void> {
    this.layers.set(kind, layers);
    await this.lines.inTurn(() => this.applyLimit(kind));
  }

  /** Pictures take the same work when nobody else is in the call, so then none are made. */
  async sendTo(hasViewers: boolean): Promise<void> {
    if (this.hasViewers === hasViewers) return;
    this.hasViewers = hasViewers;
    await this.lines.inTurn(() => this.limitAll());
  }

  private async send(kind: CallPictureKind, track: MediaStreamTrack | undefined): Promise<void> {
    const line = this.ownLines[kind];
    if (line !== undefined && line.direction !== "stopped") {
      await line.sender.replaceTrack(track ?? null);
      await this.lines.use("out", this.listUsedLines());
    }
    if (track === undefined) return;
    if (line?.currentDirection?.startsWith("send") !== true) {
      throw new Error("Teams does not take this picture");
    }
    await this.lines.inTurn(() => this.applyLimit(kind));
  }

  private async tell(picture: Omit<ShowPictureInput, "callId">): Promise<void> {
    await callDaemonRpc("calls.show", { callId: this.callId, ...picture });
  }

  private listUsedLines(): ReadonlyArray<string> {
    return [...this.shown].flatMap(([kind, track]) => {
      const mid = track === undefined ? undefined : this.ownLines[kind]?.mid;
      return mid === undefined || mid === null ? [] : [mid];
    });
  }

  private async limitAll(): Promise<void> {
    await Promise.all([this.applyLimit("camera"), this.applyLimit("screen")]);
  }

  private async applyLimit(kind: CallPictureKind): Promise<void> {
    const sender = this.ownLines[kind]?.sender;
    if (sender === undefined) return;
    const layers = this.layers.get(kind) ?? FIRST_LAYERS[kind];
    await limitPicture(sender, kind, this.hasViewers ? layers : []);
  }
}
