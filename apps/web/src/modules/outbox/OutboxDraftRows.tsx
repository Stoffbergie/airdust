import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import type { RowNotice } from "../../window/rowNotices.ts";
import type { LocalDraftEntry } from "../writing/drafts/savedDraftEntries.ts";
import { OutboxNoticeRow } from "./OutboxNoticeRow.tsx";

function OutboxDraftRow(props: {
  readonly draft: LocalDraftEntry;
  readonly notice: RowNotice | undefined;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const { draft, notice, selected } = props;
  if (notice !== undefined) return <OutboxNoticeRow source={draft.source} notice={notice} />;
  return (
    <button
      type="button"
      data-outbox-row
      data-draft-id={draft.id}
      onClick={props.onSelect}
      className={`flex h-[48px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left ${
        selected ? "bg-surface-selected" : ""
      }`}
    >
      <SourceBrandIcon kind={draft.source} size={20} />
      <span className="max-w-[160px] min-w-0 shrink truncate text-[14px] font-semibold text-ink">
        {draft.title}
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink-secondary">
        {draft.preview}
      </span>
      <span className="shrink-0 text-[12.5px] text-ink-muted">Draft</span>
    </button>
  );
}

/** The drafts nobody finished, with the ones just discarded still in their place. */
export function OutboxDraftRows(props: {
  readonly entries: ReadonlyArray<{ readonly id: string; readonly draft: LocalDraftEntry }>;
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  readonly selectedDraftId: string | null;
  readonly hasQueuedItems: boolean;
  readonly onSelect: (id: string) => void;
}) {
  if (props.entries.length === 0) return null;
  return (
    <div className={props.hasQueuedItems ? "mt-5" : ""}>
      {props.hasQueuedItems && (
        <h3 className="mb-1.5 px-3 text-[12px] font-medium text-ink-muted">Drafts</h3>
      )}
      {props.entries.map(({ id, draft }) => (
        <OutboxDraftRow
          key={id}
          draft={draft}
          notice={props.noticeById.get(id)}
          selected={props.selectedDraftId === id}
          onSelect={() => props.onSelect(id)}
        />
      ))}
    </div>
  );
}
