/** A device that is on. It has no id when it is only the usual one, which can change. */
export interface OpenedDevice {
  readonly track: MediaStreamTrack;
  readonly deviceId: string | undefined;
}

/** Opens the chosen device, or the usual one when nothing was chosen or it is gone. */
export async function openChosen(
  deviceId: string | undefined,
  describe: (chosen: MediaTrackConstraints) => MediaStreamConstraints,
): Promise<OpenedDevice> {
  if (deviceId === undefined) return { track: await openTrack(describe({})), deviceId };
  try {
    return { track: await openTrack(describe({ deviceId: { exact: deviceId } })), deviceId };
  } catch (error) {
    if (!(error instanceof OverconstrainedError)) throw error;
    return { track: await openTrack(describe({})), deviceId: undefined };
  }
}

async function openTrack(constraints: MediaStreamConstraints): Promise<MediaStreamTrack> {
  const [track] = (await navigator.mediaDevices.getUserMedia(constraints)).getTracks();
  if (track === undefined) throw new Error("There is no such device");
  return track;
}
