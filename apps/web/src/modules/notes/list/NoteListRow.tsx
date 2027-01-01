import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { PageRow } from "./pageTree.ts";

const START = 8;
const STEP = 18;
const MOST_STEPS = 6;

/** One page in the tree, or one note of Apple Notes below it. */
export const NoteListRow = memo(function NoteListRow({
  note,
  index,
  isDropTarget,
}: {
  readonly note: PageRow;
  readonly index: number;
  /** A page is held over this one, to go inside it. */
  readonly isDropTarget: boolean;
}) {
  const title = note.title || "New note";
  return (
    <ListboxItem
      value={note.id}
      index={index}
      label={title}
      data-row-id={note.id}
      draggable={note.isOwn}
      data-drop-target={isDropTarget || undefined}
      style={{ paddingLeft: START + Math.min(note.depth, MOST_STEPS) * STEP }}
      className="airdust-row flex h-[30px] w-full shrink-0 cursor-pointer items-center gap-[7px] rounded-[7px] pr-2 text-left text-[13px] leading-[18px] text-ink-secondary -outline-offset-2 select-none data-[drop-target]:bg-soft-strong! data-[drop-target]:text-ink data-[selected]:bg-surface-selected data-[selected]:font-semibold data-[selected]:text-ink data-[selected]:outline-none"
    >
      <Icon name={note.locked ? "lock" : "note"} size="small" className="text-ink-muted" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {note.isFlagged && (
        <Icon name="flag" size="small" label="Flagged" filled className="text-flag" />
      )}
    </ListboxItem>
  );
});
