/** Opens the chosen device, or the usual one when nothing was chosen or it is gone. */
export async function openChosen(
  deviceId: string | undefined,
  describe: (chosen: MediaTrackConstraints) => MediaStreamConstraints,
): Promise<MediaStream> {
  const { mediaDevices } = navigator;
  if (deviceId === undefined) return mediaDevices.getUserMedia(describe({}));
  try {
    return await mediaDevices.getUserMedia(describe({ deviceId: { exact: deviceId } }));
  } catch (error) {
    if (!(error instanceof OverconstrainedError)) throw error;
    return mediaDevices.getUserMedia(describe({}));
  }
}
