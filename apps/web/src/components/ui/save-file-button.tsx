import { Check, Download } from "lucide-react";

import type { AttachmentView } from "@airdust/contracts";

import { handleFileResult } from "../../lib/fileFailures.ts";
import { cancelFile, saveFile, useFileTransfer } from "../../lib/fileTransfers.ts";
import { IconButton } from "./icon-button.tsx";

const RING_LENGTH = 44;

function ProgressRing(props: { readonly share: number | undefined }) {
  const isUnknown = props.share === undefined;
  const offset = isUnknown ? RING_LENGTH * 0.7 : RING_LENGTH * (1 - props.share);
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 18 18"
      fill="none"
      strokeWidth={1.75}
      aria-hidden
      className={isUnknown ? "animate-spin" : undefined}
    >
      <circle cx={9} cy={9} r={7} className="stroke-ink/12" />
      <circle
        cx={9}
        cy={9}
        r={7}
        strokeLinecap="round"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={offset}
        className={
          isUnknown
            ? "origin-center -rotate-90 stroke-ink"
            : "origin-center -rotate-90 stroke-ink transition-[stroke-dashoffset] duration-200 ease-linear"
        }
      />
    </svg>
  );
}

/** Saves a file to Downloads. Shows how far it is, and pressing it then stops it. */
export function SaveFileButton(props: { readonly itemId: string; readonly file: AttachmentView }) {
  const { itemId, file } = props;
  const ref = { itemId, partId: file.id };
  const transfer = useFileTransfer(ref);

  if (transfer?.state === "running") {
    if (transfer.action !== "save") {
      return (
        <IconButton label="Wait for file to finish opening" disabled>
          <Download size={16} strokeWidth={1.75} className="opacity-45" />
        </IconButton>
      );
    }
    const { receivedBytes, totalBytes = file.sizeBytes } = transfer;
    const share = totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : undefined;
    return (
      <IconButton label="Stop downloading" onClick={() => cancelFile(ref)}>
        <ProgressRing share={share} />
      </IconButton>
    );
  }
  if (transfer?.state === "saved") {
    const label = transfer.isConfirmed ? "Saved to Downloads" : "Download started";
    return (
      <IconButton label={label} onClick={() => undefined}>
        <Check size={16} strokeWidth={2} className="text-ok" />
      </IconButton>
    );
  }
  const failed = transfer?.state === "failed" && transfer.action === "save" ? transfer : undefined;
  const failedLabel = failed && `Try again. ${failed.reason ?? "Couldn’t download"}`;
  const handleSave = () => {
    void saveFile(ref).then((res) => {
      handleFileResult({ itemId, file }, res, "Could not download this file");
    });
  };
  return (
    <IconButton label={failedLabel ?? "Download"} onClick={handleSave}>
      <Download
        size={16}
        strokeWidth={1.75}
        className={failed === undefined ? "" : "text-danger"}
      />
    </IconButton>
  );
}
