import { type RowNotice, useNoticeInView } from "../lib/rowNotices.ts";
import type { LocalDraftEntry } from "../lib/savedDraftEntries.ts";
import { RowNoticeUndo } from "./RowNoticeUndo.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

/** Says in the place of an unsent message that it was just discarded, with its Undo. */
export function OutboxNoticeRow(props: {
  readonly source: LocalDraftEntry["source"];
  readonly notice: RowNotice;
}) {
  const { source, notice } = props;
  const rowRef = useNoticeInView(notice);
  return (
    <div ref={rowRef} className="flex h-[48px] w-full items-center gap-2.5 px-3">
      <span className="opacity-50">
        <SourceBrandIcon kind={source} size={20} />
      </span>
      <span className="max-w-[160px] min-w-0 shrink truncate text-[14px] text-ink-secondary">
        {notice.name}
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink-muted">{notice.text}</span>
      <RowNoticeUndo notice={notice} />
    </div>
  );
}
