import type { RowNotice } from "../../../window/rowNotices.ts";
import { RowNoticeUndo } from "../../../window/RowNoticeUndo.tsx";

/** Says in the place of a page that it was just deleted, with its Undo. */
export function NoteNoticeRow({ notice }: { readonly notice: RowNotice }) {
  return (
    <div className="flex h-[30px] w-full shrink-0 items-center gap-2 px-2 text-[13px]">
      <span className="min-w-0 truncate text-ink-secondary">{notice.name}</span>
      <span className="min-w-0 flex-1 truncate text-ink-muted">{notice.text}</span>
      <RowNoticeUndo notice={notice} />
    </div>
  );
}
