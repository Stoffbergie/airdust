import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { sanitizeImageUrl } from "@teamdust/shared/richMessage";

import { openExternalLink } from "../lib/external.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { ICON, SMALL_ICON } from "./ui/icons.tsx";

export interface EnlargedImage {
  readonly src: string;
  readonly alt: string;
  readonly name?: string | undefined;
}

export interface ImageGalleryState {
  readonly images: ReadonlyArray<EnlargedImage>;
  readonly index: number;
}

interface ImageViewerProps {
  readonly gallery: ImageGalleryState | null;
  readonly onStep: (delta: number) => void;
  readonly onClose: () => void;
}

/** Full-window lightbox gallery with keyboard stepping and zoom for inline and attached images. */
export function ImageViewer({ gallery, onStep, onClose }: ImageViewerProps) {
  const [zoomed, setZoomed] = useState(false);
  const current = gallery ? (gallery.images[gallery.index] ?? null) : null;
  const total = gallery ? gallery.images.length : 0;
  const hasMultiple = total > 1;

  useEffect(() => {
    if (current === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowLeft" && hasMultiple) {
        event.preventDefault();
        event.stopPropagation();
        setZoomed(false);
        onStep(-1);
      } else if (event.key === "ArrowRight" && hasMultiple) {
        event.preventDefault();
        event.stopPropagation();
        setZoomed(false);
        onStep(1);
      } else if (event.key === "z" || event.key === "Z") {
        event.preventDefault();
        event.stopPropagation();
        setZoomed((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [current, hasMultiple, onClose, onStep]);

  if (gallery === null || current === null) return null;
  const safeSrc = sanitizeImageUrl(current.src);
  if (safeSrc === null) return null;

  const isExternalHttp = safeSrc.startsWith("https://") || safeSrc.startsWith("http://");
  const label = current.name || current.alt || "Image";

  const handleDownload = () => {
    if (isExternalHttp) {
      void openExternalLink(safeSrc);
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = safeSrc;
    anchor.download = current.name || "image.png";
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
        className="fixed top-5 right-5 z-50 flex items-center gap-1 rounded-popover border border-popover-border bg-popover/95 px-2.5 py-1.5 shadow-popover app-no-drag"
      >
        <span className="max-w-52 truncate px-1.5 text-label text-fg-read">{label}</span>
        {hasMultiple ? (
          <div className="flex items-center gap-0.5 border-x border-hairline px-1.5">
            <IconButton
              label="Previous image"
              size="small"
              onClick={() => {
                setZoomed(false);
                onStep(-1);
              }}
            >
              <ChevronLeftIcon {...SMALL_ICON} />
            </IconButton>
            <span
              data-gallery-counter=""
              className="px-1 text-meta text-secondary tabular select-none"
            >
              {gallery.index + 1} of {total}
            </span>
            <IconButton
              label="Next image"
              size="small"
              onClick={() => {
                setZoomed(false);
                onStep(1);
              }}
            >
              <ChevronRightIcon {...SMALL_ICON} />
            </IconButton>
          </div>
        ) : null}
        <IconButton
          label={zoomed ? "Fit to window" : "Zoom in"}
          size="small"
          onClick={() => setZoomed((prev) => !prev)}
        >
          {zoomed ? <ZoomOutIcon {...SMALL_ICON} /> : <ZoomInIcon {...SMALL_ICON} />}
        </IconButton>
        {isExternalHttp ? (
          <IconButton
            label="Open original image"
            size="small"
            onClick={() => void openExternalLink(safeSrc)}
          >
            <ExternalLinkIcon {...SMALL_ICON} />
          </IconButton>
        ) : (
          <IconButton label="Download image" size="small" onClick={handleDownload}>
            <DownloadIcon {...SMALL_ICON} />
          </IconButton>
        )}
        <IconButton label="Close image viewer" size="small" onClick={onClose}>
          <XIcon {...ICON} />
        </IconButton>
      </div>

      <div
        onClick={(event) => event.stopPropagation()}
        className={
          zoomed
            ? "max-h-[calc(100vh-96px)] max-w-[calc(100vw-80px)] overflow-auto rounded-panel border border-panel-border bg-panel shadow-panel"
            : "flex items-center justify-center"
        }
      >
        <img
          src={safeSrc}
          alt={current.alt}
          data-enlarged-image=""
          data-zoomed={zoomed ? "true" : "false"}
          onClick={() => setZoomed((prev) => !prev)}
          className={
            zoomed
              ? "max-w-none origin-top-left scale-150 cursor-zoom-out"
              : "max-h-[calc(100vh-96px)] max-w-[calc(100vw-80px)] cursor-zoom-in rounded-panel border border-panel-border bg-panel object-contain shadow-panel"
          }
        />
      </div>
    </div>
  );
}
