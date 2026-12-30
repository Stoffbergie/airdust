// @effect-diagnostics globalFetch:off
import { toast } from "@ui-sdk/react/toast";
import type { ClipboardEvent, DragEvent, SyntheticEvent } from "react";

import {
  callDaemonRpc,
  type DaemonRpcEnvelope,
  fetchFromDaemon,
} from "@airdust/client-runtime/daemonClient";
import { readFailure, refuse } from "@airdust/shared/knownFailure";

import { isDraftSending, readUploads, setUploads } from "./draftActivity.ts";
import { showFailure, showFailureNotice } from "./notices.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

/** A file that was sent from this account before. */
export interface RecentFile extends AttachedFileItem {
  readonly accountId: string;
}

/** A file from this Mac, or one that was sent before. */
export type PickedFile = File | RecentFile;

/** Which files a conversation takes. Teams keeps all others in SharePoint, out of reach here. */
export type AcceptedFiles = "any" | "pictures";

/** Says which files an account can send. */
export function findAcceptedFiles(accountId: string | undefined): AcceptedFiles {
  return accountId?.startsWith("teams:") === true ? "pictures" : "any";
}

/** The pictures Teams takes. */
export const PICTURE_TYPES = "image/png,image/jpeg,image/gif";

export function isPicture(file: File | AttachedFileItem): boolean {
  return PICTURE_TYPES.split(",").includes(file instanceof File ? file.type : file.mimeType);
}

/** Leaves out files that cannot be sent from here, and says so. */
export function keepAccepted(
  files: ReadonlyArray<PickedFile>,
  accepted: AcceptedFiles,
): ReadonlyArray<PickedFile> {
  if (accepted === "any" || files.every(isPicture)) return files;
  toast("Teams takes PNG, JPEG and GIF pictures from here. Send other files in Teams itself");
  return files.filter(isPicture);
}

function readSize(file: PickedFile): number {
  return file instanceof File ? file.size : file.sizeBytes;
}

/** A file that was moved, changed or locked since it was picked cannot be read any more. */
async function requireReadable(file: File): Promise<void> {
  await file
    .slice(0, 1)
    .arrayBuffer()
    .catch(() =>
      refuse("A file cannot be read. Check that it is still there, then attach it again"),
    );
}

async function saveFile(file: PickedFile): Promise<AttachedFileItem> {
  if (!(file instanceof File)) {
    return callDaemonRpc<AttachedFileItem>("mail.attachRecentFile", {
      accountId: file.accountId,
      fileId: file.id,
    });
  }
  await requireReadable(file);
  const response = await fetchFromDaemon(
    `/api/outgoing-files?name=${encodeURIComponent(file.name)}`,
    {
      method: "POST",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
    },
  );
  const payload = (await response.json()) as DaemonRpcEnvelope<AttachedFileItem>;
  if (!response.ok || payload.result === undefined) {
    throw readFailure(payload, `Could not attach ${file.name}`);
  }
  return payload.result;
}

/** Whether a paste is text, also when a picture of itself comes along as from Excel. */
export function isPastedText(clipboard: DataTransfer): boolean {
  if (clipboard.files.length === 0) return true;
  const html = new DOMParser().parseFromString(clipboard.getData("text/html"), "text/html");
  return html.body.textContent.trim() !== "" && clipboard.getData("text/plain").trim() !== "";
}

/** The browser hands out a folder as a file that nobody can read. */
function withoutFolders(transfer: DataTransfer): ReadonlyArray<File> {
  const items = [...transfer.items].filter(({ kind }) => kind === "file");
  return [...transfer.files].filter(
    (_file, index) => items[index]?.webkitGetAsEntry()?.isDirectory !== true,
  );
}

/** Event handlers that take files dropped or pasted onto an element. */
export function fileDropHandlers(
  onFiles: (files: ReadonlyArray<File>) => void,
  folderText = "A folder cannot be attached. Compress it, or add its files",
) {
  const takeFiles = (event: SyntheticEvent, transfer: DataTransfer): void => {
    if (transfer.files.length === 0) return;
    event.preventDefault();
    const files = withoutFolders(transfer);
    if (files.length < transfer.files.length) {
      showFailureNotice({ text: folderText });
    }
    if (files.length > 0) onFiles(files);
  };
  return {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => takeFiles(event, event.dataTransfer),
    onPaste: (event: ClipboardEvent) => {
      const isInTextField =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.matches("input, textarea"));
      if (isInTextField && isPastedText(event.clipboardData)) return;
      takeFiles(event, event.clipboardData);
    },
  };
}

/**
 * Copies picked, dropped or pasted files to the daemon for one draft. The draft is kept from the
 * start, so that the files reach it when it is no longer on screen, or nobody when it is gone.
 */
export async function attachFiles(
  draft: {
    readonly id: string;
    readonly previousIds?: ReadonlyArray<string> | undefined;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
  },
  picked: ReadonlyArray<PickedFile>,
  actions: {
    readonly keepDraft: () => void;
    readonly addFiles: (files: ReadonlyArray<AttachedFileItem>) => void;
    readonly onDone?: (() => void) | undefined;
  },
): Promise<void> {
  if (picked.length === 0 || isDraftSending(draft.id)) return;
  const previousWaiting = (draft.previousIds ?? []).flatMap((prevId) => readUploads(prevId));
  const waiting = [...readUploads(draft.id), ...picked];
  const sizes = [
    ...previousWaiting.map(readSize),
    ...waiting.map(readSize),
    ...draft.attachments.map((file) => file.sizeBytes),
  ];
  if (sizes.reduce((sum, size) => sum + size, 0) > MAX_TOTAL_BYTES) {
    toast("Attachments can be 20 MB together at most");
    return;
  }
  setUploads(draft.id, waiting);
  actions.keepDraft();
  const uploads = await Promise.allSettled(picked.map(saveFile));
  actions.addFiles(
    uploads.flatMap((upload) => (upload.status === "fulfilled" ? upload.value : [])),
  );
  const finished = new Set(picked);
  setUploads(
    draft.id,
    readUploads(draft.id).filter((file) => !finished.has(file)),
  );
  actions.onDone?.();
  for (const upload of uploads) {
    if (upload.status === "fulfilled") continue;
    showFailure(upload.reason, "Could not attach a file");
  }
}
