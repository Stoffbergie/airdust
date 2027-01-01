/** The sound of the others, on the speaker that was chosen or else the one of the Mac. */
export class OthersSound {
  private readonly player = new Audio();
  /** Told which speaker it uses now, or none when it is the one of the Mac. */
  private readonly onSpeaker: (speakerId: string | undefined) => void;
  private latestChoice = "";

  constructor(onSpeaker: (speakerId: string | undefined) => void) {
    this.onSpeaker = onSpeaker;
    navigator.mediaDevices.addEventListener("devicechange", this.onDevices);
  }

  async play(track: MediaStreamTrack): Promise<void> {
    this.player.srcObject = new MediaStream([track]);
    await this.player.play().catch(() => undefined);
  }

  /** Keeps the speaker it has when this one does not work. */
  async choose(speakerId: string): Promise<void> {
    this.latestChoice = speakerId;
    try {
      await this.player.setSinkId(speakerId);
    } finally {
      if (this.latestChoice === speakerId) this.onSpeaker(this.player.sinkId || undefined);
    }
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
    if (isThere) return;
    this.latestChoice = "";
    await this.player.setSinkId("").catch(() => undefined);
    if (this.player.sinkId !== sinkId) this.onSpeaker(this.player.sinkId || undefined);
  }
}
