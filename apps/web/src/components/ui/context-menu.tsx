import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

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
const MAX_ROW_HEIGHT = 31;

function moveMenuFocus(container: HTMLElement | null, step: number | "first" | "last"): void {
  if (container === null) return;
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  if (buttons.length === 0) return;
  if (step === "first") {
    buttons[0]?.focus();
    return;
  }
  if (step === "last") {
    buttons[buttons.length - 1]?.focus();
    return;
  }
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const nextIdx = idx < 0 ? 0 : (idx + step + buttons.length) % buttons.length;
  buttons[nextIdx]?.focus();
}

/** Gives focus back to what opened a menu, unless what was picked took it. */
function returnFocus(opener: Element | null): void {
  window.requestAnimationFrame(() => {
    const isFocusFree = document.activeElement === null || document.activeElement === document.body;
    if (isFocusFree && opener instanceof HTMLElement) opener.focus();
  });
}

function ContextMenuRow({
  entry,
  onClose,
}: {
  readonly entry: ContextMenuEntry;
  readonly onClose: () => void;
}) {
  if (entry.type === "separator") {
    return <hr className="my-1 border-0 border-t border-hairline" />;
  }
  if (entry.type === "label") {
    return (
      <div className="truncate px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-ink-muted">
        {entry.label}
      </div>
    );
  }
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        entry.onSelect();
        onClose();
      }}
      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors focus-visible:bg-surface-selected ${
        entry.danger
          ? "text-danger hover:bg-danger-soft"
          : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
      }`}
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        {entry.icon !== undefined && <span className="shrink-0 opacity-75">{entry.icon}</span>}
        <span className="truncate">{entry.label}</span>
      </span>
      {entry.count !== undefined && entry.count > 0 && (
        <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
          {String(entry.count)}
        </span>
      )}
    </button>
  );
}

/** Viewport-clamped, portaled floating context menu with full keyboard navigation. */
export function ContextMenu({ x, y, ariaLabel, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    openerRef.current ??= document.activeElement;
    moveMenuFocus(menuRef.current, "first");
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const opener = openerRef.current;
      const togglesMenu = opener?.ariaHasPopup === "menu" && opener.contains(target);
      if (menuRef.current?.contains(target) === false && !togglesMenu) onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onCloseRef.current();
        returnFocus(openerRef.current);
      }
    };
    const onScroll = (event: Event) => {
      if (menuRef.current !== null && menuRef.current.contains(event.target as Node)) {
        return;
      }
      onCloseRef.current();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveMenuFocus(menuRef.current, 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveMenuFocus(menuRef.current, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveMenuFocus(menuRef.current, "first");
    } else if (event.key === "End") {
      event.preventDefault();
      moveMenuFocus(menuRef.current, "last");
    }
  };

  const activeTheme =
    document.querySelector<HTMLElement>("[data-theme]")?.getAttribute("data-theme") ?? undefined;
  const tallestHeight = items.length * MAX_ROW_HEIGHT + 16;
  const clampedX = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
  const clampedY = Math.max(8, Math.min(y, window.innerHeight - tallestHeight - 8));

  return createPortal(
    <div
      ref={menuRef}
      data-theme={activeTheme}
      role="menu"
      tabIndex={-1}
      aria-label={ariaLabel}
      onKeyDown={handleMenuKeyDown}
      style={{
        left: `${String(clampedX)}px`,
        top: `${String(clampedY)}px`,
        width: `${String(MENU_WIDTH)}px`,
        maxHeight: `calc(100vh - ${String(clampedY + 8)}px)`,
      }}
      className="airdust-no-drag fixed z-50 overflow-y-auto rounded-[10px] border border-hairline bg-[var(--sheet-canvas)] p-1.5 text-ink shadow-[var(--shadow-popover)]"
    >
      {items.map((entry) => (
        <ContextMenuRow
          key={entry.id}
          entry={entry}
          onClose={() => {
            onClose();
            returnFocus(openerRef.current);
          }}
        />
      ))}
    </div>,
    document.body,
  );
}
