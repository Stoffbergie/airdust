import { type RefObject, useEffect, useRef, useState } from "react";

import type { OutboxItemView } from "@airdust/contracts";

import { formatSyncedTime } from "../lib/networkActions.ts";
import {
  describeOutboxReason,
  describeOutboxSubtitle,
  isOutboxProblem,
} from "../lib/outboxLabels.ts";
import type { LocalDraftEntry } from "../lib/savedDraftEntries.ts";
import { useRowsInView } from "../lib/useRowsInView.ts";
import { OutboxDetailPane } from "./OutboxDetailPane.tsx";
import { OutboxDraftPane } from "./OutboxDraftPane.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ROW_GAP, WindowedRows } from "./ui/windowed-rows.tsx";

const OUTBOX_ROW_HEIGHT = 48;
const OUTBOX_ROW_PITCH = OUTBOX_ROW_HEIGHT + ROW_GAP;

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

function scrollRowIntoView(
  container: HTMLDivElement | null,
  index: number,
  itemCount: number,
): void {
  if (container === null) return;
  if (index >= itemCount) {
    const draftEl = container.querySelector<HTMLElement>(
      `[data-draft-index="${String(index - itemCount)}"]`,
    );
    draftEl?.scrollIntoView({ block: "nearest" });
    return;
  }
  const top = index * OUTBOX_ROW_PITCH;
  const bottom = top + OUTBOX_ROW_HEIGHT;
  if (top < container.scrollTop) container.scrollTop = top;
  else if (bottom > container.scrollTop + container.clientHeight) {
    container.scrollTop = bottom - container.clientHeight;
  }
}

function OutboxRow(props: {
  readonly item: OutboxItemView;
  readonly selected: boolean;
  readonly isOffline: boolean;
  readonly onSelect: () => void;
}) {
  const { item, selected, isOffline } = props;
  const problem = isOutboxProblem(item);
  const preview = item.text.trim() || item.fileNames.join(", ");
  const rightMeta =
    problem && !isOffline
      ? describeOutboxReason(item, isOffline)
      : (formatSyncedTime(item.writtenAt) ?? "");
  return (
    <button
      type="button"
      onClick={props.onSelect}
      className={`flex h-[48px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left ${
        selected ? "bg-surface-selected" : ""
      }`}
    >
      <SourceBrandIcon kind={item.source} size={20} />
      <span className="max-w-[160px] min-w-0 shrink truncate text-[14px] font-semibold text-ink">
        {item.title || item.subject || "Draft"}
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink-secondary">{preview}</span>
      <span className="inline-flex max-w-[150px] shrink-0 items-center gap-1.5 text-[12.5px] text-ink-muted tabular-nums">
        {problem && !isOffline && (
          <span className="h-2 w-2 shrink-0 rounded-full bg-flag" aria-hidden="true" />
        )}
        <span className="truncate">{rightMeta}</span>
      </span>
    </button>
  );
}

function DraftsListSection(props: {
  readonly drafts: ReadonlyArray<LocalDraftEntry>;
  readonly selectedDraftId: string | null;
  readonly hasQueuedItems: boolean;
  readonly onSelect: (id: string) => void;
}) {
  if (props.drafts.length === 0) return null;
  return (
    <div className={props.hasQueuedItems ? "mt-5" : ""}>
      {props.hasQueuedItems && (
        <h3 className="mb-1.5 px-3 text-[12px] font-medium text-ink-muted">Drafts</h3>
      )}
      {props.drafts.map((draft, index) => (
        <button
          key={draft.id}
          type="button"
          data-draft-index={index}
          onClick={() => props.onSelect(draft.id)}
          className={`flex h-[48px] w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left ${
            props.selectedDraftId === draft.id ? "bg-surface-selected" : ""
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
      ))}
    </div>
  );
}

function useOutboxKeyboardNav(options: {
  readonly allIds: ReadonlyArray<string>;
  readonly itemCount: number;
  readonly selectedIndex: number;
  readonly shortcutsDisabled: boolean;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
}): void {
  const { allIds, itemCount, selectedIndex, shortcutsDisabled, scrollRef, onSelect, onClose } =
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
          scrollRowIntoView(scrollRef.current, nextIndex, itemCount);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [allIds, itemCount, onClose, onSelect, scrollRef, selectedIndex, shortcutsDisabled]);
}

function OutboxHeader({ subtitle }: { readonly subtitle: string }) {
  return (
    <header className="airdust-drag-region flex h-[54px] shrink-0 items-center gap-3 border-b border-hairline px-5 lg:px-8">
      <h2 className="shrink-0 text-[16px] font-semibold tracking-[-0.015em] text-ink">Outbox</h2>
      <p className="min-w-0 truncate text-[14px] text-ink-muted">{subtitle}</p>
    </header>
  );
}

/** Full-page Outbox listing every waiting, held, failed, uncertain, and drafted message. */
export function OutboxView(props: OutboxViewProps) {
  const {
    items,
    drafts = [],
    initialSelectedId = null,
    isOffline,
    shortcutsDisabled = false,
    onClose,
  } = props;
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
    itemCount: items.length,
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
        <div
          ref={scrollRef}
          className="relative isolate mx-5 mt-3 mb-4 min-h-0 flex-1 overflow-y-auto pr-1 lg:mx-8"
        >
          <HoverGlide rows="button" className="rounded-[10px] bg-surface-hover" />
          {items.length === 0 && drafts.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[14px] text-ink-muted">
              Nothing waiting
            </div>
          ) : (
            <>
              {items.length > 0 && (
                <WindowedRows
                  count={items.length}
                  rowHeight={OUTBOX_ROW_HEIGHT}
                  top={0}
                  inView={inView}
                  kept={selectedIndex < items.length ? [selectedIndex] : []}
                >
                  {(index) => {
                    const entry = items[index];
                    if (entry === undefined) return <div key={`missing-${String(index)}`} />;
                    return (
                      <OutboxRow
                        key={entry.id}
                        item={entry}
                        selected={selectedItem?.id === entry.id}
                        isOffline={isOffline}
                        onSelect={() => setSelectedId(entry.id)}
                      />
                    );
                  }}
                </WindowedRows>
              )}
              <DraftsListSection
                drafts={drafts}
                selectedDraftId={selectedDraft?.id ?? null}
                hasQueuedItems={items.length > 0}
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
