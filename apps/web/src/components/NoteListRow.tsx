import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { Icon } from "./ui/icon.tsx";

/** One note in the list: its title, when it changed, and the first thing still to do in it. */
export const NoteListRow = memo(function NoteListRow({
  note,
  index,
}: {
  readonly note: NoteSummaryView;
  readonly index: number;
}) {
  const { snippet, checklistDone, checklistTotal } = note;
  const title = note.title || "New note";
  return (
    <ListboxItem
      value={note.id}
      index={index}
      label={title}
      data-row-id={note.id}
      className="airdust-row block h-[55px] w-full shrink-0 cursor-pointer rounded-[9px] px-3 py-[9px] text-left -outline-offset-2 select-none data-[selected]:bg-surface-selected data-[selected]:outline-none"
    >
      <span className="flex items-center gap-2 text-[13.5px] leading-[19px] font-medium text-ink">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {note.isFlagged && (
          <Icon name="flag" size="small" label="Flagged" filled className="text-flag" />
        )}
        <span className="shrink-0 text-[12px] font-normal text-ink-muted tabular-nums">
          {note.updatedTime}
        </span>
      </span>
      <span className="flex items-center gap-2 text-[12.5px] leading-[18px] text-ink-muted">
        {note.locked && <Icon name="lock" size="small" />}
        {checklistTotal > 0 && (
          <span className="inline-flex shrink-0 items-center gap-2 text-[12px] tabular-nums">
            <Icon name="reminders" size="small" />
            {String(checklistDone)}/{String(checklistTotal)}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{snippet || "No text yet"}</span>
      </span>
    </ListboxItem>
  );
});
