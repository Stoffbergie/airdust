import { sanitizeImageUrl } from "@teamdust/shared/richMessage";
import { DownloadIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useEffect } from "react";

import { openExternalLink } from "../lib/external.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON } from "./ui/icons.tsx";

export interface EnlargedImage {
  readonly src: string;
  readonly alt: string;
  readonly name?: string | undefined;
}

interface ImageViewerProps {
  readonly image: EnlargedImage | null;
  readonly onClose: () => void;
}

/** Lightweight full-window lightbox for inline and attached images. */
export function ImageViewer({ image, onClose }: ImageViewerProps) {
  useEffect(() => {
    if (image === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [image, onClose]);

  if (image === null) return null;
  const safeSrc = sanitizeImageUrl(image.src);
  if (safeSrc === null) return null;

  const isExternalHttp = safeSrc.startsWith("https://") || safeSrc.startsWith("http://");
  const label = image.name || image.alt || "Image";

  const handleDownload = () => {
    if (isExternalHttp) {
      void openExternalLink(safeSrc);
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = safeSrc;
    anchor.download = image.name || "image.png";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-image-viewer=""
      onClick={onClose}
      className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-scrim p-10 outline-none"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="app-no-drag fixed top-5 right-5 z-50 flex items-center gap-1 rounded-popover border border-popover-border bg-popover/95 px-2.5 py-1.5 shadow-popover"
      >
        <span className="max-w-60 truncate px-1.5 text-label text-fg-read">{label}</span>
        {isExternalHttp ? (
          <IconButton
            label="Open original image"
            size="header"
            onClick={() => void openExternalLink(safeSrc)}
          >
            <ExternalLinkIcon size={15} strokeWidth={2.2} />
          </IconButton>
        ) : (
          <IconButton label="Download image" size="header" onClick={handleDownload}>
            <DownloadIcon size={15} strokeWidth={2.2} />
          </IconButton>
        )}
        <IconButton label="Close image viewer" size="header" onClick={onClose}>
          <XIcon {...ICON} />
        </IconButton>
      </div>

      <img
        src={safeSrc}
        alt={image.alt}
        data-enlarged-image=""
        onClick={(event) => event.stopPropagation()}
        className="max-h-[calc(100vh-96px)] max-w-[calc(100vw-80px)] cursor-default rounded-row border border-composer-border bg-composer object-contain shadow-composer"
      />
    </div>
  );
}
