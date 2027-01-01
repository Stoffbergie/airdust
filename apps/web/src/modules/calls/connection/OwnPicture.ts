import { findProblem, type MediaProblem } from "../lobby/useMediaInput.ts";
import type { OpenedDevice } from "../openChosen.ts";

/** An own picture as the screen shows it. It is on from the click, also while it still opens. */
export interface OwnPictureView {
  readonly isOn: boolean;
  readonly stream?: MediaStream;
  /** Why it did not come on, or went off by itself. */
  readonly problem?: MediaProblem;
  /** The same in words, when the others could not get it. */
  readonly reason?: string | undefined;
}

export interface OwnPictureOptions {
  readonly open: () => Promise<OpenedDevice>;
  readonly onChange: (view: OwnPictureView) => void;
  /** Which device it uses now, or none when it is the usual one. */
  readonly onDevice?: (deviceId: string | undefined) => void;
}

/**
 * The own camera or screen in a call. It goes off when the connection is lost, and only a click
 * turns it on again.
 */
export class OwnPicture {
  private readonly options: OwnPictureOptions;
  private view: OwnPictureView = { isOn: false };
  private deviceId: string | undefined;
  /** Counts what was opened or turned off, so that only the last wish holds. */
  private latestWish = 0;
  private isOpening = false;

  constructor(options: OwnPictureOptions) {
    this.options = options;
  }

  get track(): MediaStreamTrack | undefined {
    return this.view.stream?.getVideoTracks()[0];
  }

  async toggle(): Promise<void> {
    if (this.view.isOn) this.turnOff();
    else await this.turnOn();
  }

  async turnOn(): Promise<void> {
    this.show({ isOn: true });
    try {
      await this.start();
    } catch (error) {
      this.show({ isOn: false, problem: findProblem(error) });
    }
  }

  /** Moves to the device that is chosen now, and stays on the one it has when that fails. */
  async change(): Promise<void> {
    if (!this.view.isOn) return;
    if (this.track === undefined) {
      await this.turnOn();
      return;
    }
    try {
      await this.start();
    } catch (error) {
      if (this.track?.readyState === "ended") {
        this.stop({ isOn: false, problem: "missing" });
        return;
      }
      this.options.onDevice?.(this.deviceId);
      throw error;
    }
  }

  turnOff(): void {
    this.stop({ isOn: false });
  }

  /** Turns `track` off because the others do not get it, unless another one took its place. */
  giveUp(track: MediaStreamTrack | undefined, reason: string | undefined): void {
    if (track === undefined || this.track !== track) return;
    this.stop({ isOn: false, problem: "failed", reason });
  }

  /** Fails when it does not open, unless something else was wished for meanwhile. */
  private async start(): Promise<void> {
    this.latestWish += 1;
    const wish = this.latestWish;
    this.isOpening = true;
    const opened = await this.options
      .open()
      .catch((error: unknown) => {
        if (wish === this.latestWish) throw error;
      })
      .finally(() => {
        if (wish === this.latestWish) this.isOpening = false;
      });
    if (opened === undefined) return;
    const { track, deviceId } = opened;
    if (wish !== this.latestWish) {
      track.stop();
      return;
    }
    track.addEventListener("ended", () => {
      if (this.track === track && !this.isOpening) this.stop({ isOn: false, problem: "missing" });
    });
    const before = this.track;
    this.deviceId = deviceId;
    this.show({ isOn: true, stream: new MediaStream([track]) });
    before?.stop();
    this.options.onDevice?.(deviceId);
  }

  private stop(view: OwnPictureView): void {
    this.latestWish += 1;
    this.isOpening = false;
    this.track?.stop();
    this.show(view);
  }

  private show(view: OwnPictureView): void {
    this.view = view;
    this.options.onChange(view);
  }
}
