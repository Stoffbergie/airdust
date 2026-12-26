import { ArrowDownToLine, ArrowUpRight, Check, X } from "lucide-react";

import type { AttachmentView } from "@airdust/contracts";

import { isDesktopHost, openExternalLink } from "../../lib/desktopHost.ts";
import { formatFileProgress } from "../../lib/fileSize.ts";
import {
  cancelFile,
  type FileTransfer,
  openFile,
  saveFile,
  useFileTransfer,
} from "../../lib/fileTransfers.ts";
import { FileName } from "./file-name.tsx";
import { FileTypeIcon } from "./file-type-icon.tsx";

const SIDE_BUTTON =
  "relative flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:text-ink";
/** Comes in from just above while the row is pointed at or has the focus. */
const SHOWN_ON_HOVER =
  "-translate-y-[3px] opacity-0 transition-[opacity,translate] duration-[140ms] group-hover/file:translate-y-0 group-hover/file:opacity-100 group-focus-within/file:translate-y-0 group-focus-within/file:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100";

type RunningTransfer = Extract<FileTransfer, { readonly state: "running" }>;

function ProgressLine(props: { readonly transfer: RunningTransfer; readonly totalBytes: number }) {
  const share = props.totalBytes > 0 ? props.transfer.receivedBytes / props.totalBytes : 0;
  return (
    <span className="absolute right-[34px] bottom-0.5 left-9 h-0.5 overflow-hidden rounded-[1px] bg-ink/12">
      <span
        className="block h-full origin-left bg-ink transition-transform duration-200 ease-linear"
        style={{ transform: `scaleX(${String(Math.min(1, share))})` }}
      />
    </span>
  );
}

function savedAnnouncement(name: string, transfer: FileTransfer | undefined): string {
  if (transfer?.state !== "saved") return "";
  return transfer.isConfirmed ? `Saved ${name} to Downloads` : `Download started for ${name}`;
}

function saveButtonCopy(
  name: string,
  transfer: FileTransfer | undefined,
): { readonly label: string; readonly title: string } {
  if (transfer?.state === "saved") {
    return {
      label: savedAnnouncement(name, transfer),
      title: transfer.isConfirmed ? "Saved to Downloads" : "Download started",
    };
  }
  if (isDesktopHost()) {
    return { label: `Save ${name} to Downloads`, title: "Save to Downloads" };
  }
  return { label: `Download ${name}`, title: "Download" };
}

function FileRowSideAction(props: {
  readonly file: AttachmentView;
  readonly transfer: FileTransfer | undefined;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  readonly onOpen: () => void;
}) {
  const { file, transfer } = props;
  if (transfer?.state === "running") {
    return (
      <button
        type="button"
        aria-label={`Stop downloading ${file.name}`}
        onClick={props.onCancel}
        className={SIDE_BUTTON}
      >
        <X size={14} strokeWidth={1.75} />
      </button>
    );
  }
  if (transfer?.state === "saved" || file.isDownloaded) {
    const isSaved = transfer?.state === "saved";
    const copy = saveButtonCopy(file.name, transfer);
    return (
      <button
        type="button"
        aria-label={copy.label}
        title={copy.title}
        onClick={isSaved ? undefined : props.onSave}
        className={
          isSaved ? `${SIDE_BUTTON} text-ok hover:text-ok` : `${SIDE_BUTTON} ${SHOWN_ON_HOVER}`
        }
      >
        {isSaved ? (
          <Check size={15} strokeWidth={2} />
        ) : (
          <ArrowDownToLine size={15} strokeWidth={1.75} />
        )}
      </button>
    );
  }
  if (file.webUrl === undefined) return null;
  return (
    <button
      type="button"
      aria-label={`Open ${file.name} in browser`}
      title="Opens in the browser"
      onClick={props.onOpen}
      className={`${SIDE_BUTTON} ${SHOWN_ON_HOVER}`}
    >
      <ArrowUpRight size={15} strokeWidth={1.75} />
    </button>
  );
}

/** A file with its size. Pressing it opens it, the arrow saves it to Downloads. */
export function FileRow(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly retryUndownloaded?: boolean | undefined;
}) {
  const { itemId, file } = props;
  const ref = { itemId, partId: file.id };
  const transfer = useFileTransfer(ref);
  const running = transfer?.state === "running" ? transfer : undefined;
  const totalBytes = running?.totalBytes ?? file.sizeBytes;
  const { webUrl } = file;
  const canOpen = file.isDownloaded || webUrl !== undefined || props.retryUndownloaded === true;

  const save = () => {
    void saveFile(ref);
  };
  const open = () => {
    if (!file.isDownloaded && webUrl !== undefined) return openExternalLink(webUrl);
    void openFile(ref, "open");
  };

  return (
    <div className="group/file relative -ml-2 flex w-max max-w-full items-center rounded-[9px] pr-2 text-[14px] leading-5 hover:bg-ink/5">
      <button
        type="button"
        disabled={!canOpen || running !== undefined}
        onClick={open}
        className="flex min-w-0 items-center gap-[9px] rounded-[9px] py-1.5 pr-1.5 pl-2 text-left enabled:cursor-pointer"
      >
        <FileTypeIcon name={file.name} />
        <FileName name={file.name} className="min-w-0 font-medium text-ink" />
        {transfer?.state !== "failed" && (
          <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
            {running === undefined
              ? file.sizeLabel
              : formatFileProgress(running.receivedBytes, totalBytes)}
          </span>
        )}
      </button>
      {transfer?.state === "failed" && (
        <span className="mr-1 shrink-0 text-[13px] text-danger">
          Couldn’t download.{" "}
          <button
            type="button"
            onClick={transfer.action === "save" ? save : open}
            className="cursor-pointer font-semibold text-ink hover:underline"
          >
            Try again
          </button>
        </span>
      )}
      <FileRowSideAction
        file={file}
        transfer={transfer}
        onCancel={() => cancelFile(ref)}
        onSave={save}
        onOpen={open}
      />
      {running !== undefined && totalBytes > 0 && (
        <ProgressLine transfer={running} totalBytes={totalBytes} />
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {savedAnnouncement(file.name, transfer)}
      </span>
    </div>
  );
}
