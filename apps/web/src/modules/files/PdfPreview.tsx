import { useEffect, useRef, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { PreviewNote } from "../../ui/preview-note.tsx";
import { isDesktopHost } from "../../window/desktopHost.ts";
import { toFileUrl } from "../chat/messages/messageFiles.ts";
import { usePdfAddress, usePdfPage } from "./pdfViewer.ts";
import { PreviewWindow } from "./PreviewWindow.tsx";
import { isShownAsPdf, useShowFailure } from "./shownFiles.ts";

/** No sandbox, because the PDF viewer does not start in one. The daemon only sends real PDFs here. */
function PdfFrame(props: {
  readonly name: string;
  readonly address: string;
  readonly onFail: (isRefused: boolean) => void;
}) {
  const [isLoaded, setIsLoaded] = useState(false);
  return (
    <div className="relative flex min-h-0 w-full flex-1">
      {!isLoaded && (
        <div className="absolute inset-0 flex">
          <PreviewNote state="opening" />
        </div>
      )}
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- // react-doctor-disable-next-line react-doctor/iframe-missing-sandbox */}
      <iframe
        title={props.name}
        src={props.address}
        onLoad={({ currentTarget }) => {
          setIsLoaded(true);
          try {
            const { contentDocument, contentWindow } = currentTarget;
            if (contentDocument?.contentType !== "application/json") return;
            const [answer] = contentWindow?.performance.getEntriesByType("navigation") ?? [];
            props.onFail((answer as PerformanceNavigationTiming).responseStatus === 403);
          } catch {
            void 0;
          }
        }}
        className="min-h-0 w-full border-0"
      />
    </div>
  );
}

/** A PDF in a large window, with its pages at the left. */
export function PdfPreview(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly onClose: () => void;
}) {
  const { itemId, file, onClose } = props;
  const isDesktop = isDesktopHost();
  const pageRef = useRef<number | undefined>(undefined);
  const fileUrl = toFileUrl(itemId, file.id, isShownAsPdf(file) ? "pdf" : "whole");
  const { address, themeKey } = usePdfAddress(fileUrl, pageRef, isDesktop);
  const shown = usePdfPage(onClose, isDesktop, themeKey);
  useEffect(() => {
    if (shown !== undefined) pageRef.current = shown.page;
  }, [shown]);
  const { hasFailed, fail } = useShowFailure(file, onClose);
  const pages = file.previewPages === undefined ? "" : `${String(file.previewPages)} pages`;
  const note = shown === undefined ? pages : `Page ${String(shown.page)} of ${String(shown.count)}`;

  return (
    <PreviewWindow itemId={itemId} file={file} note={note} onClose={onClose}>
      {hasFailed || !navigator.pdfViewerEnabled ? (
        <PreviewNote state="failed" />
      ) : (
        <PdfFrame
          key={isDesktop ? themeKey : "browser"}
          name={file.name}
          address={address}
          onFail={fail}
        />
      )}
    </PreviewWindow>
  );
}
