// @effect-diagnostics globalTimers:off
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { countPages, fitMailsToPage, type MailFit, PAGE } from "../lib/printedMail.ts";
import { IconButton } from "./ui/icon-button.tsx";

const SHOWN_WIDTH = 272;
const SCALE = SHOWN_WIDTH / PAGE.width;
const IMAGE_WAIT_MS = 10_000;

function describePages(page: number, count: number, fileCount: number): string {
  const pages = count === 1 ? "1 page" : `Page ${String(page)} of ${String(count)}`;
  if (fileCount === 0) return pages;
  return `${pages}, and ${fileCount === 1 ? "1 file" : `${String(fileCount)} files`}`;
}

/** The pages as they come out of the printer, one at a time. */
export function MailPrintPreview(props: {
  readonly html: string | undefined;
  /** Hears how each mail was fitted to the page, which the paper has to do as well. */
  readonly onFitted: (fits: ReadonlyArray<MailFit>) => void;
  readonly isColour: boolean;
  readonly fileCount: number;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const loadedHtmlRef = useRef<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(1);

  const show = (next: number) => {
    setPage(next);
    frameRef.current?.contentWindow?.scrollTo((next - 1) * PAGE.width, 0);
  };
  const layOut = () => {
    const doc = frameRef.current?.contentDocument;
    if (!doc || props.html === undefined) return;
    props.onFitted(fitMailsToPage(doc));
    const pages = countPages(doc);
    setCount(pages);
    show(Math.min(page, pages));
  };
  const layOutRef = useRef(layOut);
  useEffect(() => {
    layOutRef.current = layOut;
  });
  useEffect(() => {
    const html = props.html;
    if (html === undefined) return;
    const timer = setTimeout(() => {
      if (loadedHtmlRef.current !== html) layOutRef.current();
    }, IMAGE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [props.html]);

  return (
    <>
      <header className="flex h-[54px] shrink-0 items-center gap-0.5 pr-2.5 pl-5">
        <b className="flex-1 text-[14px] font-semibold text-ink tabular-nums" aria-live="polite">
          {props.html === undefined ? "" : describePages(page, count, props.fileCount)}
        </b>
        {count > 1 && (
          <>
            <IconButton label="Page before" onClick={() => show(Math.max(1, page - 1))}>
              <ChevronLeft size={17} strokeWidth={2} />
            </IconButton>
            <IconButton label="Next page" onClick={() => show(Math.min(count, page + 1))}>
              <ChevronRight size={17} strokeWidth={2} />
            </IconButton>
          </>
        )}
      </header>
      <div className="flex min-h-0 flex-1 justify-center overflow-x-hidden overflow-y-auto pt-1.5 pb-4">
        <div
          className={`shrink-0 overflow-hidden shadow-[var(--shadow-popover)] ${props.isColour ? "" : "grayscale"}`}
          style={{ width: SHOWN_WIDTH, height: PAGE.height * SCALE }}
        >
          <iframe
            ref={frameRef}
            title="Page preview"
            tabIndex={-1}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            srcDoc={props.html ?? ""}
            onLoad={() => {
              loadedHtmlRef.current = props.html;
              layOut();
            }}
            className="pointer-events-none origin-top-left border-0 bg-white"
            style={{
              width: PAGE.width,
              height: PAGE.height,
              transform: `scale(${String(SCALE)})`,
              colorScheme: "light",
            }}
          />
        </div>
      </div>
    </>
  );
}
