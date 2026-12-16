import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { buildFlatPaletteActions } from "../lib/paletteActions.ts";
import type {
  ChatChannel,
  GlobalSearchResponse,
  InboxItem,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { CommandPaletteDefaults } from "./CommandPaletteDefaults.tsx";
import { CommandPaletteHits } from "./CommandPaletteHits.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface CommandPaletteModalProps {
  readonly allInboxItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
  readonly onClose: () => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string, channelId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
}

function useDebouncedPaletteSearch(
  trimmed: string,
  onSearch: (query: string) => Promise<GlobalSearchResponse>,
) {
  const [searchState, setSearchState] = useState<{
    readonly query: string;
    readonly result: GlobalSearchResponse | null;
    readonly error: boolean;
  }>({ query: "", result: null, error: false });
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (trimmed.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onSearch(trimmed)
        .then((res) => {
          if (!cancelled) {
            setSearchState({ query: trimmed, result: res, error: false });
            setActiveIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchState({ query: trimmed, result: null, error: true });
            setActiveIndex(0);
          }
        });
    }, 65);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, onSearch]);

  return { searchState, activeIndex, setActiveIndex };
}

/**
 * Global `⌘K` search palette (`09`) querying `airdustd` live with keyboard navigation, debounced
 * queries, and Doop shortcut footer.
 */
export function CommandPaletteModal({
  allInboxItems,
  channels,
  onSearch,
  onClose,
  onJumpTo,
  onOpenChannel,
  onOpenCompose,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = query.trim();
  const { searchState, activeIndex, setActiveIndex } = useDebouncedPaletteSearch(trimmed, onSearch);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const callbacks = { onJumpTo, onOpenChannel, onOpenCompose, onClose };
  const isLoading = trimmed.length > 0 && searchState.query !== trimmed;
  const activeResult =
    trimmed.length > 0 && searchState.query === trimmed ? searchState.result : null;
  const flatActions =
    trimmed.length > 0 && activeResult !== null
      ? buildFlatPaletteActions(activeResult, callbacks)
      : [];

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatActions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatActions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatActions.length) % flatActions.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      flatActions[activeIndex]?.run();
    }
  };

  return (
    <OverlayShell onClose={onClose} title="Search Airdust" align="top" widthClass="w-[640px]">
      <header className="flex h-[50px] shrink-0 items-center gap-3 border-b border-hairline px-5">
        <Search size={16} strokeWidth={2} className="shrink-0 text-ink-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Search mail, chats, calendar, notes, and reminders"
          placeholder="Search mail, chats, calendar, notes..."
          className="min-w-0 flex-1 border-0 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-[5px] border border-hairline-strong bg-surface-subtle px-1.5 py-0.5 text-[11px] text-ink-muted"
        >
          Esc
        </button>
      </header>
      <div className="max-h-[380px] overflow-y-auto pb-2">
        {trimmed.length > 0 ? (
          <CommandPaletteHits
            query={trimmed}
            loading={isLoading}
            error={searchState.query === trimmed && searchState.error}
            result={activeResult}
            activeIndex={activeIndex}
            onHoverIndex={setActiveIndex}
            flatActions={flatActions}
          />
        ) : (
          <CommandPaletteDefaults
            allInboxItems={allInboxItems}
            channels={channels}
            onJumpTo={onJumpTo}
            onOpenChannel={onOpenChannel}
            onOpenCompose={onOpenCompose}
            onClose={onClose}
          />
        )}
      </div>
      <footer className="flex h-9 shrink-0 items-center justify-between border-t border-hairline bg-surface-subtle px-5 text-[11.5px] text-ink-muted">
        <div className="inline-flex items-center gap-3">
          <span>↑↓ Navigate</span>
          <span>↩ Open</span>
        </div>
        <span>Esc Close</span>
      </footer>
    </OverlayShell>
  );
}
