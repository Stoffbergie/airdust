import { useId, useRef } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { useFileStart } from "../lib/fileStarts.ts";
import { FileStartRows } from "./FileStartRows.tsx";

/**
 * The first rows of a table or lines of a text, under the name of the file. Pressing them opens it.
 * Their room is taken before they are here and stays when there are none, so nothing moves.
 */
export function FileStartTile(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly isTable: boolean;
  readonly onOpen: () => void;
}) {
  const { itemId, file, isTable } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const contentId = useId();
  const { start, hasFailed, wasKept } = useFileStart({ itemId, partId: file.id, isTable }, ref);
  if (hasFailed && wasKept) return null;
  return (
    <button
      ref={ref}
      type="button"
      aria-label={`Show ${file.name}`}
      aria-describedby={contentId}
      onClick={props.onOpen}
      className={`mb-1.5 flex w-[min(560px,100%)] cursor-pointer flex-col overflow-hidden rounded-[12px] bg-ink/4 text-left contain-content hover:bg-ink/6 ${wasKept ? "" : "h-[188px]"}`}
    >
      <span id={contentId} className="contents">
        {hasFailed && <span className="m-auto text-[13px] text-ink-muted">No preview</span>}
        {start !== undefined && (
          <span className={`w-full ${wasKept ? "" : "airdust-backdrop-enter"}`}>
            <FileStartRows start={start} isTable={isTable} />
          </span>
        )}
      </span>
    </button>
  );
}
