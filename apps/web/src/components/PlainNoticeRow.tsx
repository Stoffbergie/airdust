import { type RowNotice, useNoticeInView } from "../lib/rowNotices.ts";
import { RowNoticeUndo } from "./RowNoticeUndo.tsx";

/** Says in the place of a note or reminder that it was just deleted, with its Undo. */
export function PlainNoticeRow({ notice }: { readonly notice: RowNotice }) {
  const rowRef = useNoticeInView(notice);
  return (
    <div ref={rowRef} className="flex h-[55px] w-full shrink-0 items-center gap-2.5 px-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] leading-[19px] text-ink-secondary">
          {notice.name}
        </div>
        <div role="status" className="truncate text-[12.5px] leading-[18px] text-ink-muted">
          {notice.text}
        </div>
      </div>
      <RowNoticeUndo notice={notice} />
    </div>
  );
}
