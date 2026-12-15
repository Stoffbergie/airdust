import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { IconButton } from "./ui/icon-button.tsx";
import { SMALL_ICON } from "./ui/icons.tsx";

interface InChatFindBarProps {
  readonly query: string;
  readonly matchCount: number;
  readonly activeIndex: number;
  readonly searching: boolean;
  readonly onQueryChange: (next: string) => void;
  readonly onStep: (delta: number) => void;
  readonly onClose: () => void;
}

/** Floating in-conversation find bar for searching the active chat. */
export function InChatFindBar({
  query,
  matchCount,
  activeIndex,
  searching,
  onQueryChange,
  onStep,
  onClose,
}: InChatFindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const hasQuery = query.trim().length > 0;
  let countLabel = "";
  if (hasQuery) {
    if (matchCount > 0) countLabel = `${activeIndex + 1} of ${matchCount}`;
    else if (searching) countLabel = "Searching…";
    else countLabel = "0 matches";
  }

  return (
    <div
      data-in-chat-find=""
      role="search"
      aria-label="Find in conversation"
      className="absolute top-2 right-5 z-30 flex w-[min(360px,calc(100%-40px))] animate-(--animate-popover-in) items-center gap-1 rounded-popover border border-popover-border bg-popover/95 px-2.5 py-1.5 shadow-popover"
    >
      <SearchIcon size={14} strokeWidth={2.2} className="shrink-0 text-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        placeholder="Find in chat"
        aria-label="Find in chat"
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Enter" && matchCount > 0) {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          }
        }}
        className="min-w-0 flex-1 bg-transparent px-1 text-label text-fg outline-none select-text placeholder:text-secondary"
      />
      {countLabel.length > 0 ? (
        <span
          data-find-count=""
          className="shrink-0 px-1 text-meta text-secondary tabular select-none"
        >
          {countLabel}
        </span>
      ) : null}
      <IconButton
        label="Previous match"
        size="small"
        disabled={matchCount === 0}
        onClick={() => onStep(-1)}
      >
        <ChevronUpIcon {...SMALL_ICON} />
      </IconButton>
      <IconButton
        label="Next match"
        size="small"
        disabled={matchCount === 0}
        onClick={() => onStep(1)}
      >
        <ChevronDownIcon {...SMALL_ICON} />
      </IconButton>
      <IconButton label="Close find" size="small" onClick={onClose}>
        <XIcon {...SMALL_ICON} />
      </IconButton>
    </div>
  );
}
