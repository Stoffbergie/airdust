import { useId, useRef } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { useFileStart } from "../lib/fileStarts.ts";
import { FileStartRows } from "./FileStartRows.tsx";

/**
 * The first rows of a table or lines of a text, under the name of the file. Pressing them opens it.
 * Their room is taken before they are here, so nothing moves, and folds away when there are none.
 */
export function FileStartTile(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly isTable: boolean;
  readonly onOpen: () => void;
}) {
  const { itemId, file, isTable } = props;
  const ref = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const { start, hasFailed, wasKept } = useFileStart({ itemId, partId: file.id, isTable }, ref);
  const heldRoom = wasKept ? "mb-1.5" : "mb-1.5 h-[188px]";
  return (
    <div
      ref={ref}
      className={`w-[min(560px,100%)] transition-[height,margin] duration-200 motion-reduce:transition-none ${hasFailed ? "-mt-0.5 h-0" : heldRoom}`}
    >
      {!hasFailed && (
        <button
          type="button"
          aria-label={`Show ${file.name}`}
          aria-describedby={contentId}
          onClick={props.onOpen}
          className="flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[12px] bg-ink/4 text-left contain-content hover:bg-ink/6"
        >
          <span id={contentId} className="contents">
            {start !== undefined && (
              <span className={`w-full ${wasKept ? "" : "airdust-backdrop-enter"}`}>
                <FileStartRows start={start} isTable={isTable} />
              </span>
            )}
          </span>
        </button>
      )}
    </div>
  );
}
