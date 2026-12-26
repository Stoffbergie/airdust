import { ArrowDownToLine, ArrowUpRight, X } from "lucide-react";

import type { AttachmentView } from "@airdust/contracts";

import { openExternalLink } from "../../lib/desktopHost.ts";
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
  "-translate-y-[3px] opacity-0 transition-[opacity,translate] duration-[140ms] group-hover/file:translate-y-0 group-hover/file:opacity-100 group-focus-within/file:translate-y-0 group-focus-within/file:opacity-100";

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

/** A file with its size. Pressing it opens it, the arrow saves it to Downloads. */
export function FileRow(props: { readonly itemId: string; readonly file: AttachmentView }) {
  const { itemId, file } = props;
  const ref = { itemId, partId: file.id };
  const transfer = useFileTransfer(ref);
  const running = transfer?.state === "running" ? transfer : undefined;
  const totalBytes = running?.totalBytes ?? file.sizeBytes;
  const { webUrl } = file;
  const canOpen = file.isDownloaded || webUrl !== undefined;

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
      {running !== undefined && (
        <>
          <button
            type="button"
            aria-label={`Stop downloading ${file.name}`}
            onClick={() => cancelFile(ref)}
            className={SIDE_BUTTON}
          >
            <X size={14} strokeWidth={1.75} />
          </button>
          {totalBytes > 0 && <ProgressLine transfer={running} totalBytes={totalBytes} />}
        </>
      )}
      {running === undefined && file.isDownloaded && (
        <button
          type="button"
          aria-label={`Save ${file.name} to Downloads`}
          title="Save to Downloads"
          onClick={save}
          className={`${SIDE_BUTTON} ${SHOWN_ON_HOVER}`}
        >
          <ArrowDownToLine size={15} strokeWidth={1.75} />
        </button>
      )}
      {!file.isDownloaded && webUrl !== undefined && (
        <button
          type="button"
          aria-label={`Open ${file.name} in browser`}
          title="Opens in the browser"
          onClick={open}
          className={`${SIDE_BUTTON} ${SHOWN_ON_HOVER}`}
        >
          <ArrowUpRight size={15} strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}
