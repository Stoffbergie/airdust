// @effect-diagnostics globalFetch:off
import type { DaemonRpcEnvelope } from "@airdust/client-runtime/daemonClient";
import type { NoteFile } from "@airdust/contracts";
import { readFailure } from "@airdust/shared/app/knownFailure";

const PICTURE_TYPES = "image/png,image/jpeg,image/gif,image/webp";

/** Lets someone choose pictures. Nothing happens when they choose none. */
export function choosePictures(onFiles: (files: ReadonlyArray<File>) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = PICTURE_TYPES;
  input.multiple = true;
  input.addEventListener("change", () => onFiles([...(input.files ?? [])]));
  input.click();
}

/** Keeps a picture in Airdust, before it is put in a note. */
export async function uploadPicture(file: File): Promise<NoteFile> {
  const response = await fetch(`/api/note-files?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  const payload = (await response.json()) as DaemonRpcEnvelope<NoteFile>;
  if (!response.ok || payload.result === undefined) {
    throw readFailure(payload, `${file.name} could not be added.`);
  }
  return payload.result;
}
