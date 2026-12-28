import { findProblem, type MediaProblem } from "../useMediaInput.ts";

/** An own picture as the screen shows it. It is on from the click, also while it still opens. */
export interface OwnPictureView {
  readonly isOn: boolean;
  readonly stream?: MediaStream;
  /** Why it did not come on, or went off by itself. */
  readonly problem?: MediaProblem;
  /** The same in words, when the others could not get it. */
  readonly reason?: string | undefined;
}

/**
 * The own camera or screen in a call. It goes off when the connection is lost, and only a click
 * turns it on again.
 */
export class OwnPicture {
  private view: OwnPictureView = { isOn: false };
  private readonly open: () => Promise<MediaStreamTrack>;
  private readonly onChange: (view: OwnPictureView) => void;

  constructor(open: () => Promise<MediaStreamTrack>, onChange: (view: OwnPictureView) => void) {
    this.open = open;
    this.onChange = onChange;
  }

  get track(): MediaStreamTrack | undefined {
    return this.view.stream?.getVideoTracks()[0];
  }

  async toggle(): Promise<void> {
    if (this.view.isOn) this.turnOff();
    else await this.turnOn();
  }

  async turnOn(): Promise<void> {
    this.track?.stop();
    const opening = this.show({ isOn: true });
    try {
      const track = await this.open();
      if (this.view !== opening) {
        track.stop();
        return;
      }
      track.addEventListener("ended", () => {
        if (this.track === track) this.show({ isOn: false, problem: "missing" });
      });
      this.show({ isOn: true, stream: new MediaStream([track]) });
    } catch (error) {
      if (this.view === opening) this.show({ isOn: false, problem: findProblem(error) });
    }
  }

  turnOff(): void {
    this.track?.stop();
    this.show({ isOn: false });
  }

  /** Turns `track` off because the others do not get it, unless another one took its place. */
  giveUp(track: MediaStreamTrack | undefined, reason: string | undefined): void {
    if (track === undefined || this.track !== track) return;
    track.stop();
    this.show({ isOn: false, problem: "failed", reason });
  }

  private show(view: OwnPictureView): OwnPictureView {
    this.view = view;
    this.onChange(view);
    return view;
  }
}
