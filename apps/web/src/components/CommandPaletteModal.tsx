import { Search } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  buildDefaultPaletteActions,
  buildFlatPaletteActions,
  type JumpTo,
  matchPaletteUtilities,
  type PaletteActionEntry,
  type PaletteCallbacks,
} from "../lib/paletteActions.ts";
import type { ChatChannel, GlobalSearchResponse, InboxItem } from "../lib/workspaceTypes.ts";
import { CommandPaletteDefaults } from "./CommandPaletteDefaults.tsx";
import { CommandPaletteHits } from "./CommandPaletteHits.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface CommandPaletteModalProps {
  readonly recentItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly revision: number;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
  readonly onClose: () => void;
  readonly onJumpTo: JumpTo;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
}

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

function scrollActiveIntoView(listRef: React.RefObject<HTMLDivElement | null>): void {
  window.requestAnimationFrame(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>('[data-palette-active="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  });
}

function useDebouncedPaletteSearch(options: {
  readonly trimmed: string;
  readonly revision: number;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
  readonly onLoaded: (result: GlobalSearchResponse | null) => void;
}) {
  const { trimmed, revision, onSearch } = options;
  const [searchState, setSearchState] = useState<{
    readonly query: string;
    readonly revision: number;
    readonly result: GlobalSearchResponse | null;
    readonly error: boolean;
  }>({ query: "", revision, result: null, error: false });
  const notifyLoaded = useEffectEvent(options.onLoaded);

  useEffect(() => {
    if (trimmed.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onSearch(trimmed)
        .then((res) => {
          if (!cancelled) {
            setSearchState({ query: trimmed, revision, result: res, error: false });
            notifyLoaded(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchState({ query: trimmed, revision, result: null, error: true });
            notifyLoaded(null);
          }
        });
    }, 55);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, revision, onSearch]);

  return searchState;
}

/** Finds the selected row, which is the first one until another was selected. */
function findActiveIndex(
  actions: ReadonlyArray<PaletteActionEntry>,
  selectedKey: string | undefined,
): number {
  const selectedIndex = actions.findIndex((action) => action.key === selectedKey);
  return Math.max(0, selectedIndex);
}

interface PaletteRowsOptions {
  readonly trimmed: string;
  readonly revision: number;
  readonly defaultActions: ReadonlyArray<PaletteActionEntry>;
  readonly callbacks: PaletteCallbacks;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
}

/**
 * The rows of the palette and the selected one, which stays selected wherever it moves. Enter opens
 * the row the reader chose, or a command the query names. Without either it opens the first result,
 * and waits for it while the query is still being searched.
 */
function usePaletteRows(options: PaletteRowsOptions) {
  const { trimmed, revision, defaultActions, callbacks, onSearch } = options;
  const utilities = matchPaletteUtilities(trimmed);
  const [selectedKey, setSelectedKey] = useState(defaultActions[0]?.key);
  const waitingEnter = useRef(false);
  const searchState = useDebouncedPaletteSearch({
    trimmed,
    revision,
    onSearch,
    onLoaded: (result) => {
      const isEnterWaiting = waitingEnter.current;
      waitingEnter.current = false;
      if (result === null) return;
      const actions = buildFlatPaletteActions(result, utilities, callbacks);
      const isStillShown = actions.some((action) => action.key === selectedKey);
      if (!isStillShown) setSelectedKey(actions[0]?.key);
      if (isEnterWaiting && result.correctedQuery === undefined) actions[0]?.run();
    },
  });

  const isLoading = trimmed.length > 0 && searchState.query !== trimmed;
  const displayedResult = trimmed.length > 0 ? searchState.result : null;
  const flatActions =
    trimmed.length > 0
      ? buildFlatPaletteActions(displayedResult, utilities, callbacks)
      : defaultActions;
  const activeIndex = findActiveIndex(flatActions, selectedKey);
  const chooseIndex = (index: number) => {
    waitingEnter.current = false;
    setSelectedKey(flatActions[index]?.key);
  };

  const hoverIndex = (index: number) => {
    if (!waitingEnter.current || index !== activeIndex) chooseIndex(index);
  };

  const runActive = () => {
    const hasChosenRow = selectedKey !== undefined || utilities.named.length > 0;
    if (isLoading && !hasChosenRow) waitingEnter.current = true;
    else flatActions[activeIndex]?.run();
  };

  const startQuery = (next: string) => {
    const nextTrimmed = next.trim();
    if (nextTrimmed === trimmed) return;
    waitingEnter.current = false;
    setSelectedKey(nextTrimmed === "" ? defaultActions[0]?.key : undefined);
  };

  const moveSelection = (step: number) => {
    chooseIndex((activeIndex + step + flatActions.length) % flatActions.length);
  };

  return {
    utilities,
    flatActions,
    activeIndex,
    displayedResult,
    searchedQuery: searchState.query,
    hasFailed: searchState.query === trimmed && searchState.error,
    hoverIndex,
    moveSelection,
    runActive,
    startQuery,
  };
}

/** Global `⌘K` search palette with steady sizing, matching commands, and arrow navigation. */
export function CommandPaletteModal({
  recentItems,
  channels,
  revision,
  onSearch,
  onClose,
  onJumpTo,
  onOpenChannel,
  onOpenCompose,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const trimmed = query.trim();
  const callbacks = { onJumpTo, onOpenChannel, onOpenCompose, onClose };
  const defaultActions = buildDefaultPaletteActions(recentItems, channels, callbacks);
  const rows = usePaletteRows({ trimmed, revision, defaultActions, callbacks, onSearch });

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      rows.runActive();
      return;
    }
    const step = ARROW_STEPS[event.key];
    if (step === undefined || rows.flatActions.length === 0) return;
    event.preventDefault();
    rows.moveSelection(step);
    scrollActiveIntoView(listRef);
  };

  return (
    <OverlayShell
      onClose={onClose}
      title="Search Airdust"
      align="top"
      isInstant
      widthClass="w-[640px]"
    >
      <header className="flex h-[50px] shrink-0 items-center gap-3 border-b border-hairline px-5">
        <Search size={16} strokeWidth={2} className="shrink-0 text-ink-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            rows.startQuery(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          aria-label="Search mail, chats, calendar, notes, and reminders"
          placeholder="Search mail, chats, calendar, notes..."
          className="min-w-0 flex-1 border-0 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
      </header>
      <div ref={listRef} className="h-[360px] overflow-y-auto pb-2">
        {trimmed.length > 0 ? (
          <CommandPaletteHits
            query={trimmed}
            searchedQuery={rows.searchedQuery}
            loading={rows.searchedQuery !== trimmed}
            error={rows.hasFailed}
            result={rows.displayedResult}
            utilities={rows.utilities}
            activeIndex={rows.activeIndex}
            onHoverIndex={rows.hoverIndex}
            flatActions={rows.flatActions}
          />
        ) : (
          <CommandPaletteDefaults
            recentItems={recentItems}
            channels={channels}
            activeIndex={rows.activeIndex}
            onHoverIndex={rows.hoverIndex}
            onJumpTo={onJumpTo}
            onOpenChannel={onOpenChannel}
            onOpenCompose={onOpenCompose}
            onClose={onClose}
          />
        )}
      </div>
    </OverlayShell>
  );
}
