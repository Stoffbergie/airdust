import * as Electron from "electron";

/** Lets macOS ask the person for the camera or microphone when it has not yet. */
export async function askForDevices(
  mediaTypes: ReadonlyArray<"video" | "audio">,
): Promise<boolean> {
  if (mediaTypes.length === 0) return false;
  if (process.platform !== "darwin") return true;
  for (const mediaType of mediaTypes) {
    const device = mediaType === "video" ? "camera" : "microphone";
    if (!(await Electron.systemPreferences.askForMediaAccess(device))) return false;
  }
  return true;
}
