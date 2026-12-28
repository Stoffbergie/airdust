import { findProblem, type MediaProblem } from "../useMediaInput.ts";
import { findUsualDevice, limitSound, openMicrophone } from "./ownSound.ts";

type OnChange = (isOn: boolean, problem?: MediaProblem) => void;

/**
 * The own microphone in a call. It is only opened the first time it is turned on, and moves along
 * when another one is chosen, when the Mac switches to another one, or when it is unplugged.
 */
export class Microphone {
  private readonly onChange: OnChange;
  private deviceId: string | undefined;
  private isWanted: boolean;
  private track: MediaStreamTrack | undefined;
  private sender: RTCRtpSender | undefined;
  private opening: Promise<void> | undefined;
  /** Another one is on its way, which the others need not see as muted. */
  private isChanging = false;
  /** What the Mac itself used when the microphone was opened. */
  private usualDevice: string | undefined;

  constructor(isOn: boolean, deviceId: string | undefined, onChange: OnChange) {
    this.isWanted = isOn;
    this.deviceId = deviceId;
    this.onChange = onChange;
  }

  get isMuted(): boolean {
    return !this.isWanted || (this.track === undefined && !this.isChanging);
  }

  /** Sends the microphone over this line of the connection from now on. */
  async attach(sender: RTCRtpSender): Promise<void> {
    this.sender = sender;
    navigator.mediaDevices.addEventListener("devicechange", this.onDevices);
    if (this.isWanted) await this.turn(true);
  }

  /** Mutes or unmutes. */
  async turn(isOn: boolean): Promise<void> {
    if (this.track !== undefined) this.track.enabled = isOn;
    this.show(isOn);
    if (!isOn || this.track !== undefined || this.sender === undefined) return;
    this.opening ??= this.open().finally(() => {
      this.opening = undefined;
    });
    await this.opening;
  }

  async choose(deviceId: string): Promise<void> {
    this.deviceId = deviceId;
    await this.openAnew();
  }

  close(): void {
    navigator.mediaDevices.removeEventListener("devicechange", this.onDevices);
    this.sender = undefined;
    this.letGo();
  }

  private letGo(): void {
    this.track?.stop();
    this.track = undefined;
  }

  private show(isOn: boolean, problem?: MediaProblem): void {
    this.isWanted = isOn;
    this.onChange(isOn, problem);
  }

  /** One that is muted is only opened again once it is turned on. */
  private async openAnew(): Promise<void> {
    if (this.track === undefined) return;
    this.letGo();
    if (!this.isWanted) return;
    this.isChanging = true;
    await this.turn(true);
    this.isChanging = false;
  }

  private async open(): Promise<void> {
    const { sender, deviceId } = this;
    const [track, usualDevice] = await Promise.all([
      openMicrophone(deviceId).catch((error: unknown) => {
        if (this.sender !== undefined) this.show(false, findProblem(error));
      }),
      findUsualDevice("audioinput"),
    ]);
    if (track === undefined || sender === undefined || this.sender !== sender) {
      track?.stop();
      return;
    }
    if (this.deviceId !== deviceId) {
      track.stop();
      await this.open();
      return;
    }
    track.enabled = this.isWanted;
    this.track = track;
    this.usualDevice = usualDevice;
    this.show(this.isWanted);
    track.addEventListener("ended", () => {
      if (this.track === track) void this.openAnew();
    });
    await sender.replaceTrack(track);
    await limitSound(sender);
  }

  private readonly onDevices = () => void this.followUsual();

  private async followUsual(): Promise<void> {
    const { track, deviceId = "default" } = this;
    if (track === undefined || deviceId !== "default") return;
    const usualDevice = await findUsualDevice("audioinput");
    if (this.track === track && usualDevice !== this.usualDevice) await this.openAnew();
  }
}
