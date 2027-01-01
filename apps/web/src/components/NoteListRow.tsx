import { ListboxItem } from "@ui-sdk/react/listbox";
import { FileText, Flag, Lock } from "lucide-react";
import { memo } from "react";

import type { PageRow } from "../lib/notes/pageTree.ts";

const START = 8;
const STEP = 18;
const MOST_STEPS = 6;

/** One page in the tree, or one note of Apple Notes below it. */
export const NoteListRow = memo(function NoteListRow({
  note,
  index,
}: {
  readonly note: PageRow;
  readonly index: number;
}) {
  const title = note.title || "New note";
  const Icon = note.locked ? Lock : FileText;
  return (
    <ListboxItem
      value={note.id}
      index={index}
      label={title}
      data-row-id={note.id}
      style={{ paddingLeft: START + Math.min(note.depth, MOST_STEPS) * STEP }}
      className="airdust-row flex h-[30px] w-full shrink-0 cursor-pointer items-center gap-[7px] rounded-[7px] pr-2 text-left text-[13px] leading-[18px] text-ink-secondary -outline-offset-2 select-none data-[selected]:bg-surface-selected data-[selected]:font-semibold data-[selected]:text-ink data-[selected]:outline-none"
    >
      <Icon size={15} strokeWidth={1.7} aria-hidden className="shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {note.isFlagged && (
        <Flag
          size={13}
          strokeWidth={2}
          aria-label="Flagged"
          className="shrink-0 fill-current text-flag"
        />
      )}
    </ListboxItem>
  );
});
