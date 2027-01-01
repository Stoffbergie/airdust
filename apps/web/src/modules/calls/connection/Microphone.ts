import { findProblem, type MediaProblem } from "../lobby/useMediaInput.ts";
import { findUsualDevice, limitSound, openMicrophone } from "./ownSound.ts";

export interface MicrophoneListener {
  readonly onChange: (isOn: boolean, problem?: MediaProblem) => void;
  /** Which one it uses now, or none when it is the one of the Mac. */
  readonly onDevice: (deviceId: string | undefined) => void;
}

/**
 * The own microphone in a call. It is only opened the first time it is turned on, and moves along
 * when another one is chosen, when the Mac switches to another one, or when it is unplugged. The
 * others go on hearing the one before until the next one is open.
 */
export class Microphone {
  private readonly listener: MicrophoneListener;
  /** The one that was chosen. Without one it follows the Mac. */
  private deviceId: string | undefined;
  private isWanted: boolean;
  private track: MediaStreamTrack | undefined;
  /** What was chosen when `track` was opened. */
  private openedId: string | undefined;
  private sender: RTCRtpSender | undefined;
  private opening: Promise<void> | undefined;
  /** What the Mac itself used when the microphone was opened. */
  private usualDevice: string | undefined;

  constructor(isOn: boolean, deviceId: string | undefined, listener: MicrophoneListener) {
    this.isWanted = isOn;
    this.deviceId = deviceId;
    this.listener = listener;
  }

  get isMuted(): boolean {
    return !this.isWanted || this.track === undefined;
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
    if (!isOn || this.track !== undefined || this.opening !== undefined) return;
    await this.openAnew();
  }

  /** Changes to another one. Fails when that does not open and the one before goes on. */
  async choose(deviceId: string): Promise<void> {
    this.deviceId = deviceId;
    if (!this.isWanted) {
      this.letGo();
      return;
    }
    try {
      await this.open();
    } catch (error) {
      if (this.track?.readyState !== "live") {
        this.giveUp(error);
        return;
      }
      this.deviceId = this.openedId;
      this.listener.onDevice(this.openedId);
      throw error;
    }
  }

  close(): void {
    navigator.mediaDevices.removeEventListener("devicechange", this.onDevices);
    this.sender = undefined;
    this.letGo();
  }

  private letGo(): void {
    this.opening = undefined;
    this.track?.stop();
    this.track = undefined;
  }

  private giveUp(error: unknown): void {
    this.letGo();
    this.show(false, findProblem(error));
  }

  private show(isOn: boolean, problem?: MediaProblem): void {
    this.isWanted = isOn;
    this.listener.onChange(isOn, problem);
  }

  /** One that is muted is only opened again once it is turned on. */
  private async openAnew(): Promise<void> {
    if (!this.isWanted) {
      this.letGo();
      return;
    }
    try {
      await this.open();
    } catch (error) {
      if (this.track?.readyState !== "live") this.giveUp(error);
    }
  }

  /** Opens the one that is chosen now. Whatever was still opening no longer counts. */
  private async open(): Promise<void> {
    const { sender } = this;
    if (sender === undefined) return;
    const opening = this.replaceTrack(sender, () => this.opening === opening);
    this.opening = opening;
    try {
      await opening;
    } catch (error) {
      if (this.opening === opening) throw error;
    } finally {
      if (this.opening === opening) this.opening = undefined;
    }
  }

  private async replaceTrack(sender: RTCRtpSender, isLatest: () => boolean): Promise<void> {
    const [{ track, deviceId }, usualDevice] = await Promise.all([
      openMicrophone(this.deviceId),
      findUsualDevice("audioinput"),
    ]);
    if (!isLatest()) {
      track.stop();
      return;
    }
    track.enabled = false;
    try {
      await sender.replaceTrack(track);
    } catch (error) {
      track.stop();
      throw error;
    }
    if (this.opening === undefined) {
      track.stop();
      return;
    }
    this.use(track, deviceId);
    this.usualDevice = usualDevice;
    await limitSound(sender).catch(() => undefined);
  }

  /** Takes the one that is sent now, so muting and closing always reach what the others hear. */
  private use(track: MediaStreamTrack, deviceId: string | undefined): void {
    this.track?.stop();
    track.enabled = this.isWanted;
    this.track = track;
    this.deviceId = deviceId;
    this.openedId = deviceId;
    track.addEventListener("ended", () => {
      if (this.track === track) void this.openAnew();
    });
    this.show(this.isWanted);
    this.listener.onDevice(deviceId);
  }

  private readonly onDevices = () => void this.followUsual();

  private async followUsual(): Promise<void> {
    const { track, deviceId = "default" } = this;
    if (track === undefined || deviceId !== "default") return;
    const usualDevice = await findUsualDevice("audioinput");
    if (this.track === track && usualDevice !== this.usualDevice) await this.openAnew();
  }
}
