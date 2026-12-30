import { ArrowDownToLine, ArrowUpRight, Check, X } from "lucide-react";

import type { AttachmentView } from "@airdust/contracts";

import {
  isDesktopHost,
  openDesktopSystemSettings,
  openExternalLink,
} from "../../lib/desktopHost.ts";
import { handleFileResult } from "../../lib/fileFailures.ts";
import { formatFileProgress } from "../../lib/fileSize.ts";
import {
  cancelFile,
  type FileTransfer,
  openFile,
  saveFile,
  useFileTransfer,
} from "../../lib/fileTransfers.ts";
import { withFileActions } from "../../lib/messageFiles.ts";
import { FileName } from "./file-name.tsx";
import { FileTypeIcon } from "./file-type-icon.tsx";

const SIDE_BUTTON =
  "relative flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted hover:text-ink";
/** Comes in from just above while the row is pointed at or has the focus. */
const SHOWN_ON_HOVER =
  "-translate-y-[3px] opacity-0 transition-[opacity,translate] duration-[140ms] group-hover/file:translate-y-0 group-hover/file:opacity-100 group-focus-within/file:translate-y-0 group-focus-within/file:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100";

const FAILURE_BUTTON = "cursor-pointer font-semibold text-ink hover:underline";

type FailedTransfer = Extract<FileTransfer, { readonly state: "failed" }>;
type RunningTransfer = Extract<FileTransfer, { readonly state: "running" }>;

function parseHostname(webUrl: string): string | undefined {
  try {
    return new URL(webUrl).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function describeExternalHost(webUrl: string | undefined): string | undefined {
  if (webUrl === undefined) return undefined;
  const host = parseHostname(webUrl);
  if (host === undefined) return undefined;
  if (host === "1drv.ms" || host.endsWith(".1drv.ms")) return "OneDrive";
  if (host === "onedrive.live.com" || host.endsWith(".onedrive.live.com")) return "OneDrive";
  if (host === "sharepoint.com" || host.endsWith(".sharepoint.com")) {
    const subdomain = host.slice(0, -".sharepoint.com".length);
    return subdomain.endsWith("-my") ? "OneDrive" : "SharePoint";
  }
  if (host === "docs.google.com" || host === "drive.google.com") return "Google Drive";
  return undefined;
}

function ProgressLine(props: { readonly transfer: RunningTransfer; readonly totalBytes: number }) {
  const share = props.totalBytes > 0 ? props.transfer.receivedBytes / props.totalBytes : 0;
  return (
    <span className="absolute right-[34px] bottom-0.5 left-9 h-0.5 overflow-hidden rounded-[1px] bg-soft-strong">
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
  const hostLabel = describeExternalHost(file.webUrl) ?? "browser";
  return (
    <button
      type="button"
      aria-label={`Open ${file.name} in ${hostLabel}`}
      title={`Open in ${hostLabel}`}
      onClick={props.onOpen}
      className={SIDE_BUTTON}
    >
      <ArrowUpRight size={15} strokeWidth={1.75} />
    </button>
  );
}

function FileRowMeta(props: {
  readonly file: AttachmentView;
  readonly running: RunningTransfer | undefined;
  readonly totalBytes: number;
  readonly isExternalFile: boolean;
}) {
  const { file, running, totalBytes, isExternalFile } = props;
  if (running !== undefined) {
    return (
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
        {formatFileProgress(running.receivedBytes, totalBytes)}
      </span>
    );
  }
  if (!isExternalFile) {
    if (file.sizeLabel.length === 0) return null;
    return (
      <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{file.sizeLabel}</span>
    );
  }
  const hostLabel = describeExternalHost(file.webUrl) ?? "Opens in browser";
  return (
    <span className="flex min-w-0 items-center gap-1 text-[13px] text-ink-muted tabular-nums">
      {file.sizeLabel.length > 0 && <span className="shrink-0">{file.sizeLabel} ·</span>}
      <span className="min-w-0 truncate">{hostLabel}</span>
    </span>
  );
}

/** What the button after the reason already says. */
const ENDS_WITH_RETRY = /\. Try again$/;

/** Why a file did not come, on its own row for as long as it is not tried again. */
function FileRowFailure(props: {
  readonly transfer: FailedTransfer;
  readonly onRetry: () => void;
}) {
  const { reason, settings } = props.transfer;
  return (
    <span
      role="alert"
      data-reason={reason === undefined ? undefined : true}
      className={`text-[13px] ${
        reason === undefined
          ? "mr-1 shrink-0 text-danger"
          : "order-last w-0 min-w-full pb-1.5 pl-[37px] text-ink-secondary"
      }`}
    >
      {reason?.replace(ENDS_WITH_RETRY, "") ?? "Couldn’t download"}.{" "}
      <button type="button" onClick={props.onRetry} className={FAILURE_BUTTON}>
        Try again
      </button>
      {settings !== undefined && (
        <button
          type="button"
          data-notice-action
          onClick={() => void openDesktopSystemSettings(settings)}
          className={`ml-2.5 ${FAILURE_BUTTON}`}
        >
          Open System Settings
        </button>
      )}
    </span>
  );
}

/**
 * A file with its size. Pressing it shows it with `onView` and opens it in its app without, the
 * arrow saves it to Downloads.
 */
export function FileRow(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly retryUndownloaded?: boolean | undefined;
  readonly onView?: (() => void) | undefined;
}) {
  const { itemId } = props;
  const file = withFileActions(itemId, props.file);
  const ref = { itemId, partId: file.id };
  const transfer = useFileTransfer(ref);
  const running = transfer?.state === "running" ? transfer : undefined;
  const totalBytes = running?.totalBytes ?? file.sizeBytes;
  const { webUrl } = file;
  const isExternalFile = !file.isDownloaded && webUrl !== undefined;
  const canOpen = file.isDownloaded || webUrl !== undefined || props.retryUndownloaded === true;

  const shown = { itemId, file, showsReason: true };
  const save = () => {
    void saveFile(ref).then((res) => handleFileResult(shown, res, "Could not download this file"));
  };
  const open = () => {
    if (props.onView !== undefined) return props.onView();
    if (!file.isDownloaded && webUrl !== undefined) return openExternalLink(webUrl);
    void openFile(ref, "open").then((res) =>
      handleFileResult(shown, res, "Could not open this file"),
    );
  };

  return (
    <div
      className={`group/file relative flex w-max max-w-full items-center pr-2 text-[14px] leading-5 has-[[data-reason]]:min-w-[min(380px,100%)] has-[[data-reason]]:flex-wrap ${
        isExternalFile
          ? "mt-0.5 rounded-[10px] bg-ink/4 hover:bg-ink/5"
          : "-ml-2 rounded-[9px] hover:bg-ink/5"
      }`}
    >
      <button
        type="button"
        disabled={!canOpen || running !== undefined}
        onClick={open}
        className={`flex min-w-0 items-center gap-[9px] rounded-[9px] py-1.5 pr-1.5 text-left group-has-[[data-reason]]/file:max-w-[calc(100%-40px)] enabled:cursor-pointer ${
          isExternalFile ? "pl-2.5" : "pl-2"
        }`}
      >
        <FileTypeIcon name={file.name} />
        <FileName
          name={file.name}
          className={`${isExternalFile ? "min-w-[6ch]" : "min-w-0"} font-medium text-ink`}
        />
        {transfer?.state !== "failed" && (
          <FileRowMeta
            file={file}
            running={running}
            totalBytes={totalBytes}
            isExternalFile={isExternalFile}
          />
        )}
      </button>
      {transfer?.state === "failed" && (
        <FileRowFailure transfer={transfer} onRetry={transfer.action === "save" ? save : open} />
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
