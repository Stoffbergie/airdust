import { useEffect, useMemo, useRef, useState } from "react";

import { EMOJI_CATEGORIES, searchEmojiCatalog } from "@teamdust/shared/reactions";

interface EmojiPickerPopoverProps {
  readonly open: boolean;
  readonly reactedKeys: ReadonlySet<string>;
  readonly onSelect: (reactionKey: string) => void;
  readonly onClose: () => void;
}

/** Searchable full emoji reaction picker beyond the 6 quick Teams reactions. */
export function EmojiPickerPopover({
  open,
  reactedKeys,
  onSelect,
  onClose,
}: EmojiPickerPopoverProps) {
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose, open]);

  const filtered = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) return null;
    return searchEmojiCatalog(trimmed);
  }, [query]);

  if (!open) return null;

  let pickerBody: React.ReactNode;
  if (filtered !== null && filtered.length === 0) {
    pickerBody = (
      <div className="py-6 text-center text-label text-secondary">No matching emoji.</div>
    );
  } else if (filtered !== null) {
    pickerBody = (
      <div className="grid grid-cols-8 gap-0.5">
        {filtered.map((choice) => {
          const active = reactedKeys.has(choice.key);
          return (
            <button
              key={choice.key}
              type="button"
              title={choice.label}
              aria-label={choice.label}
              onClick={() => {
                onSelect(choice.key);
                onClose();
              }}
              className={`flex size-8 items-center justify-center rounded-button text-ui transition-colors ${
                active
                  ? "bg-popover-chosen ring-1 ring-hairline-strong ring-inset"
                  : "hover:bg-soft"
              }`}
            >
              {choice.emoji}
            </button>
          );
        })}
      </div>
    );
  } else {
    pickerBody = (
      <div className="space-y-2.5">
        {EMOJI_CATEGORIES.map((category) => (
          <div key={category.id}>
            <div className="mb-1 px-1 text-meta font-medium text-muted">{category.label}</div>
            <div className="grid grid-cols-8 gap-0.5">
              {category.items.map((choice) => {
                const active = reactedKeys.has(choice.key);
                return (
                  <button
                    key={`${category.id}-${choice.key}`}
                    type="button"
                    title={choice.label}
                    aria-label={choice.label}
                    onClick={() => {
                      onSelect(choice.key);
                      onClose();
                    }}
                    className={`flex size-8 items-center justify-center rounded-button text-ui transition-colors ${
                      active
                        ? "bg-popover-chosen ring-1 ring-hairline-strong ring-inset"
                        : "hover:bg-soft"
                    }`}
                  >
                    {choice.emoji}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Emoji reaction picker"
      data-emoji-picker=""
      className="absolute top-full right-0 z-40 mt-1.5 flex w-72 animate-popover-in flex-col overflow-hidden rounded-popover border border-popover-border bg-popover shadow-popover"
    >
      <div className="border-b border-hairline p-2">
        <input
          type="text"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search emoji"
          aria-label="Search emoji"
          className="h-8 w-full rounded-button border border-hairline-strong bg-field px-2.5 text-label text-fg outline-none select-text placeholder:text-secondary focus:border-fg"
        />
      </div>

      <div className="max-h-64 overflow-y-auto p-2">{pickerBody}</div>
    </div>
  );
}
