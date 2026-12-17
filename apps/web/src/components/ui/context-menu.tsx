import { type ReactNode, useEffect, useRef } from "react";

/** One entry in a floating `ContextMenu`. */
export type ContextMenuEntry =
  | { readonly type: "separator"; readonly id: string }
  | { readonly type: "label"; readonly id: string; readonly label: string }
  | {
      readonly type: "item";
      readonly id: string;
      readonly label: string;
      readonly icon?: ReactNode | undefined;
      readonly count?: number | undefined;
      readonly danger?: boolean | undefined;
      readonly onSelect: () => void;
    };

interface ContextMenuProps {
  readonly x: number;
  readonly y: number;
  readonly ariaLabel: string;
  readonly items: ReadonlyArray<ContextMenuEntry>;
  readonly onClose: () => void;
}

const MENU_WIDTH = 208;

/** Viewport-clamped floating context menu for sidebar items and inbox rows. */
export function ContextMenu({ x, y, ariaLabel, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onScroll = () => onClose();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);

  const estimatedHeight = Math.min(360, items.length * 30 + 16);
  const clampedX = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
  const clampedY = Math.max(8, Math.min(y, window.innerHeight - estimatedHeight - 8));

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      style={{
        left: `${String(clampedX)}px`,
        top: `${String(clampedY)}px`,
        width: `${String(MENU_WIDTH)}px`,
      }}
      className="airdust-popover-enter fixed z-50 max-h-[360px] overflow-y-auto rounded-[10px] border border-hairline bg-[var(--sheet-canvas)] p-1.5 text-ink shadow-[var(--shadow-popover)]"
    >
      {items.map((entry) => {
        if (entry.type === "separator") {
          return <hr key={entry.id} className="my-1 border-0 border-t border-hairline" />;
        }
        if (entry.type === "label") {
          return (
            <div
              key={entry.id}
              className="truncate px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-ink-muted"
            >
              {entry.label}
            </div>
          );
        }
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            onClick={() => {
              entry.onSelect();
              onClose();
            }}
            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
              entry.danger
                ? "text-danger hover:bg-danger-soft"
                : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              {entry.icon !== undefined && (
                <span className="shrink-0 opacity-75">{entry.icon}</span>
              )}
              <span className="truncate">{entry.label}</span>
            </span>
            {entry.count !== undefined && entry.count > 0 && (
              <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
                {String(entry.count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
