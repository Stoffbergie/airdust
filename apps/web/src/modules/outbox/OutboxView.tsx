import { type RefObject, useEffect, useMemo, useRef, useState } from "react";

import type { OutboxItemView } from "@airdust/contracts";

import { useRowsInView } from "../../ui/behaviour/useRowsInView.ts";
import { HeaderWords } from "../../ui/header-words.tsx";
import { HoverGlide } from "../../ui/hover-glide.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { ROW_GAP, WindowedRows } from "../../ui/windowed-rows.tsx";
import { RowNoticeNews } from "../../window/RowNoticeNews.tsx";
import { type RowNotice, useRowNotices } from "../../window/rowNotices.ts";
import type { LocalDraftEntry } from "../writing/drafts/savedDraftEntries.ts";
import { formatSyncedTime } from "./networkActions.ts";
import { OutboxDetailPane } from "./OutboxDetailPane.tsx";
import { OutboxDraftPane } from "./OutboxDraftPane.tsx";
import { OutboxDraftRows } from "./OutboxDraftRows.tsx";
import {
  describeOutboxReason,
  describeOutboxSubtitle,
  isOutboxProblem,
  nameOutboxItem,
} from "./outboxLabels.ts";
import { OutboxNoticeRow } from "./OutboxNoticeRow.tsx";

const OUTBOX_ROW_HEIGHT = 48;
const OUTBOX_ROW_PITCH = OUTBOX_ROW_HEIGHT + ROW_GAP;

/** One line of the Outbox: a message that waits, or a draft nobody finished. */
type OutboxEntry =
  | { readonly id: string; readonly group: "waiting"; readonly item: OutboxItemView }
  | { readonly id: string; readonly group: "draft"; readonly draft: LocalDraftEntry };

type WaitingEntry = Extract<OutboxEntry, { readonly group: "waiting" }>;
type DraftEntry = Extract<OutboxEntry, { readonly group: "draft" }>;

interface OutboxViewProps {
  readonly items: ReadonlyArray<OutboxItemView>;
  readonly drafts?: ReadonlyArray<LocalDraftEntry> | undefined;
  readonly initialSelectedId?: string | null | undefined;
  readonly isOffline: boolean;
  readonly isStayingOffline: boolean;
  readonly allowSend: boolean;
  readonly canEnableSend?: boolean | undefined;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly canOpenConversation: (item: OutboxItemView) => boolean;
  readonly onTryNow: () => Promise<unknown>;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
  readonly onEnableSend: () => void;
  readonly onOpenConversation: (item: OutboxItemView) => void;
  readonly onEditMail: (item: OutboxItemView) => Promise<boolean>;
  readonly onCancelOutbox: (item: OutboxItemView) => void;
  readonly onOpenDraft?: ((draft: LocalDraftEntry) => void) | undefined;
  readonly onClose: () => void;
}

/** A message that waits to go out, or what just happened to it. */
function OutboxRow(props: {
  readonly item: OutboxItemView;
  readonly notice: RowNotice | undefined;
  readonly selected: boolean;
  readonly isOffline: boolean;
  readonly onSelect: () => void;
}) {
  const { item, notice, selected, isOffline } = props;
  if (notice !== undefined) return <OutboxNoticeRow source={item.source} notice={notice} />;
  const problem = isOutboxProblem(item);
  const preview = item.text.trim() || item.fileNames.join(", ");
  const rightMeta =
    problem && !isOffline
      ? describeOutboxReason(item, isOffline)
      : (formatSyncedTime(item.writtenAt) ?? "");
  return (
    <button
      type="button"
      data-outbox-row
      onClick={props.onSelect}
      className={`flex h-[48px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left ${
        selected ? "bg-surface-selected" : ""
      }`}
    >
      <SourceBrandIcon kind={item.source} size={20} />
      <span className="max-w-[160px] min-w-0 shrink truncate text-[14px] font-semibold text-ink">
        {nameOutboxItem(item)}
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink-secondary">{preview}</span>
      <span className="inline-flex max-w-[200px] shrink-0 items-center gap-1.5 text-[12.5px] text-ink-muted tabular-nums">
        {problem && !isOffline && (
          <span className="h-2 w-2 shrink-0 rounded-full bg-flag" aria-hidden="true" />
        )}
        <span className="truncate">{rightMeta}</span>
      </span>
    </button>
  );
}

function scrollRowIntoView(
  container: HTMLDivElement | null,
  id: string,
  waitingIds: ReadonlyArray<string>,
): void {
  if (container === null) return;
  const index = waitingIds.indexOf(id);
  if (index < 0) {
    container
      .querySelector(`[data-draft-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
    return;
  }
  const top = index * OUTBOX_ROW_PITCH;
  const bottom = top + OUTBOX_ROW_HEIGHT;
  if (top < container.scrollTop) container.scrollTop = top;
  else if (bottom > container.scrollTop + container.clientHeight) {
    container.scrollTop = bottom - container.clientHeight;
  }
}

/** Both groups of the Outbox, with what was just discarded still in its place. */
function useOutboxRows(
  items: ReadonlyArray<OutboxItemView>,
  drafts: ReadonlyArray<LocalDraftEntry>,
) {
  const entries = useMemo<ReadonlyArray<OutboxEntry>>(
    () => [
      ...items.map((item) => ({ id: item.id, group: "waiting" as const, item })),
      ...drafts.map((draft) => ({ id: draft.id, group: "draft" as const, draft })),
    ],
    [items, drafts],
  );
  const { rows, noticeById } = useRowNotices("outbox", entries);
  return {
    waiting: rows.filter((row): row is WaitingEntry => row.group === "waiting"),
    unfinished: rows.filter((row): row is DraftEntry => row.group === "draft"),
    noticeById,
  };
}

function useOutboxKeyboardNav(options: {
  readonly allIds: ReadonlyArray<string>;
  readonly waitingIds: ReadonlyArray<string>;
  readonly selectedIndex: number;
  readonly shortcutsDisabled: boolean;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
}): void {
  const { allIds, waitingIds, selectedIndex, shortcutsDisabled, scrollRef, onSelect, onClose } =
    options;
  useEffect(() => {
    if (shortcutsDisabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const inField =
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "INPUT" ||
        target?.isContentEditable === true;
      if (event.key === "Escape") {
        event.preventDefault();
        if (inField) target?.blur();
        else onClose();
        return;
      }
      if (inField || allIds.length === 0) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex = Math.min(allIds.length - 1, Math.max(0, selectedIndex + delta));
        const nextId = allIds[nextIndex];
        if (nextId !== undefined) {
          onSelect(nextId);
          scrollRowIntoView(scrollRef.current, nextId, waitingIds);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [allIds, waitingIds, onClose, onSelect, scrollRef, selectedIndex, shortcutsDisabled]);
}

function OutboxHeader({ subtitle }: { readonly subtitle: string }) {
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-3 border-b border-hairline px-5 lg:px-8">
      <h2 className="shrink-0 text-[16px] font-semibold tracking-[-0.015em] text-ink">Outbox</h2>
      <p className="min-w-0 truncate text-[14px] text-ink-muted">{subtitle}</p>
      <HeaderWords page="outbox" />
    </header>
  );
}

/** Full-page Outbox listing every waiting, held, failed, and drafted message. */
export function OutboxView(props: OutboxViewProps) {
  const {
    items,
    drafts = [],
    initialSelectedId = null,
    isOffline,
    shortcutsDisabled = false,
    onClose,
  } = props;
  const { waiting, unfinished, noticeById } = useOutboxRows(items, drafts);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inView = useRowsInView(scrollRef);
  const allIds = [...items.map((item) => item.id), ...drafts.map((draft) => draft.id)];
  const selectedIndex = Math.max(0, allIds.indexOf(selectedId ?? ""));
  const selectedItem = items[selectedIndex] ?? null;
  const selectedDraft =
    selectedItem === null ? (drafts[selectedIndex - items.length] ?? null) : null;

  useOutboxKeyboardNav({
    allIds,
    waitingIds: waiting.map(({ id }) => id),
    selectedIndex,
    shortcutsDisabled,
    scrollRef,
    onSelect: setSelectedId,
    onClose,
  });

  return (
    <main className="col-span-2 flex min-h-0 min-w-0 overflow-hidden bg-[var(--sheet-canvas)]">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <OutboxHeader subtitle={describeOutboxSubtitle(items, isOffline, drafts.length)} />
        <RowNoticeNews noticeById={noticeById} />
        <div
          ref={scrollRef}
          className="relative isolate mx-5 mt-3 mb-4 min-h-0 flex-1 overflow-y-auto pr-1 lg:mx-8"
        >
          <HoverGlide rows="[data-outbox-row]" className="rounded-[10px] bg-surface-hover" />
          {waiting.length === 0 && unfinished.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[14px] text-ink-muted">
              Nothing waiting
            </div>
          ) : (
            <>
              {waiting.length > 0 && (
                <WindowedRows
                  count={waiting.length}
                  rowHeight={OUTBOX_ROW_HEIGHT}
                  top={0}
                  inView={inView}
                  kept={[waiting.findIndex(({ id }) => id === selectedItem?.id)]}
                >
                  {(index) => {
                    const { id, item } = waiting[index]!;
                    return (
                      <OutboxRow
                        key={id}
                        item={item}
                        notice={noticeById.get(id)}
                        selected={selectedItem?.id === id}
                        isOffline={isOffline}
                        onSelect={() => setSelectedId(id)}
                      />
                    );
                  }}
                </WindowedRows>
              )}
              <OutboxDraftRows
                entries={unfinished}
                noticeById={noticeById}
                selectedDraftId={selectedDraft?.id ?? null}
                hasQueuedItems={waiting.length > 0}
                onSelect={setSelectedId}
              />
            </>
          )}
        </div>
      </section>
      {selectedItem !== null && (
        <OutboxDetailPane
          key={selectedItem.id}
          item={selectedItem}
          isOffline={isOffline}
          isStayingOffline={props.isStayingOffline}
          allowSend={props.allowSend}
          canEnableSend={props.canEnableSend}
          canOpenConversation={props.canOpenConversation(selectedItem)}
          onTryNow={props.onTryNow}
          onStayOffline={props.onStayOffline}
          onEnableSend={props.onEnableSend}
          onOpenConversation={props.onOpenConversation}
          onEditMail={props.onEditMail}
          onCancelOutbox={props.onCancelOutbox}
        />
      )}
      {selectedDraft !== null && props.onOpenDraft !== undefined && (
        <OutboxDraftPane draft={selectedDraft} onOpen={props.onOpenDraft} />
      )}
    </main>
  );
}
