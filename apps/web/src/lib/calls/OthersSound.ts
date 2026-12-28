/** The sound of the others, on the speaker that was chosen or else the one of the Mac. */
export class OthersSound {
  private readonly player = new Audio();

  async play(track: MediaStreamTrack): Promise<void> {
    navigator.mediaDevices.addEventListener("devicechange", this.onDevices);
    this.player.srcObject = new MediaStream([track]);
    await this.player.play().catch(() => undefined);
  }

  /** Keeps the speaker it has when this one is gone. */
  async choose(speakerId: string): Promise<void> {
    await this.player.setSinkId(speakerId).catch(() => undefined);
  }

  close(): void {
    navigator.mediaDevices.removeEventListener("devicechange", this.onDevices);
    this.player.srcObject = null;
  }

  private readonly onDevices = () => void this.leaveMissingSpeaker();

  private async leaveMissingSpeaker(): Promise<void> {
    const { sinkId } = this.player;
    if (sinkId === "") return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const isThere = devices.some(
      ({ kind, deviceId }) => kind === "audiooutput" && deviceId === sinkId,
    );
    if (!isThere) await this.choose("");
  }
}
