// @effect-diagnostics globalFetch:off
import { toast } from "@ui-sdk/react/toast";
import type { ClipboardEvent, DragEvent, SyntheticEvent } from "react";

import { callDaemonRpc, type DaemonRpcEnvelope } from "@airdust/client-runtime/daemonClient";

import { isDraftSending, readUploads, setUploads } from "./draftActivity.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

/** A file that was sent from this account before. */
export interface RecentFile extends AttachedFileItem {
  readonly accountId: string;
}

/** A file from this Mac, or one that was sent before. */
export type PickedFile = File | RecentFile;

function readSize(file: PickedFile): number {
  return file instanceof File ? file.size : file.sizeBytes;
}

async function saveFile(file: PickedFile): Promise<AttachedFileItem> {
  if (!(file instanceof File)) {
    return callDaemonRpc<AttachedFileItem>("mail.attachRecentFile", {
      accountId: file.accountId,
      fileId: file.id,
    });
  }
  const response = await fetch(`/api/outgoing-files?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  const payload = (await response.json()) as DaemonRpcEnvelope<AttachedFileItem>;
  if (!response.ok || payload.result === undefined) {
    throw new Error(payload.error ?? `Could not attach ${file.name}`);
  }
  return payload.result;
}

/** Formats a file size the way Finder does for small files. */
export function formatFileSize(sizeBytes: number): string {
  const kb = Math.max(1, Math.round(sizeBytes / 1024));
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${String(kb)} KB`;
}

/** Whether a paste is text, also when a picture of itself comes along as from Excel. */
export function isPastedText(clipboard: DataTransfer): boolean {
  if (clipboard.files.length === 0) return true;
  const html = new DOMParser().parseFromString(clipboard.getData("text/html"), "text/html");
  return html.body.textContent.trim() !== "" && clipboard.getData("text/plain").trim() !== "";
}

/** Event handlers that take files dropped or pasted onto an element. */
export function fileDropHandlers(onFiles: (files: ReadonlyArray<File>) => void) {
  const takeFiles = (event: SyntheticEvent, files: FileList): void => {
    if (files.length === 0) return;
    event.preventDefault();
    onFiles([...files]);
  };
  return {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => takeFiles(event, event.dataTransfer.files),
    onPaste: (event: ClipboardEvent) => {
      const isInTextField =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.matches("input, textarea"));
      if (isInTextField && isPastedText(event.clipboardData)) return;
      takeFiles(event, event.clipboardData.files);
    },
  };
}

/**
 * Copies picked, dropped or pasted files to the daemon for one draft. The draft is kept from the
 * start, so that the files reach it when it is no longer on screen, or nobody when it is gone.
 */
export async function attachFiles(
  draft: { readonly id: string; readonly attachments: ReadonlyArray<AttachedFileItem> },
  picked: ReadonlyArray<PickedFile>,
  actions: {
    readonly keepDraft: () => void;
    readonly addFiles: (files: ReadonlyArray<AttachedFileItem>) => void;
  },
): Promise<void> {
  if (picked.length === 0 || isDraftSending(draft.id)) return;
  const waiting = [...readUploads(draft.id), ...picked];
  const sizes = [...waiting.map(readSize), ...draft.attachments.map((file) => file.sizeBytes)];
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
  for (const upload of uploads) {
    if (upload.status === "fulfilled") continue;
    toast(upload.reason instanceof Error ? upload.reason.message : "Could not attach a file");
  }
}
