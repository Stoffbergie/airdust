import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { HeaderCover } from "../header-cover.tsx";
import { HoverGlide } from "../hover-glide.tsx";
import {
  DISMISS_MENUS_EVENT,
  type MenuEntry,
  MenuItemContent,
  menuRowClass,
} from "./menu-entry.tsx";

interface ContextMenuProps {
  readonly x: number;
  readonly y: number;
  readonly ariaLabel: string;
  readonly items: ReadonlyArray<MenuEntry>;
  readonly onClose: () => void;
}

const MENU_WIDTH = 208;
const MAX_ROW_HEIGHT = 32;

function moveMenuFocus(container: HTMLElement | null, step: number | "first" | "last"): void {
  if (container === null) return;
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));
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
    if (isFocusFree && opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  });
}

/** What came up by itself takes a press at once, also while a menu is open. */
const NOTICES = "[data-header-words], [data-incoming-call], [data-notice-action]";

/** Lets a press beside a menu close it, without also pressing what is under the pointer. */
function ignoreClickOfThisPress(): void {
  const press = new AbortController();
  const during = { capture: true, signal: press.signal };
  const ignore = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", ignore, during);
  window.addEventListener("pointerup", () => window.setTimeout(() => press.abort()), during);
  window.addEventListener("pointercancel", () => press.abort(), during);
  window.addEventListener("blur", () => press.abort(), { signal: press.signal });
}

function ContextMenuRow({
  entry,
  onClose,
}: {
  readonly entry: MenuEntry;
  readonly onClose: () => void;
}) {
  if (entry.type === "separator") {
    return <hr className="mx-[9px] my-1 border-0 border-t border-hairline" />;
  }
  if (entry.type === "label") {
    return (
      <div className="truncate px-[9px] pt-1.5 pb-1 text-[12px] font-medium text-ink-muted">
        {entry.label}
      </div>
    );
  }
  return (
    <button
      type="button"
      role={entry.isChosen === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={entry.isChosen}
      data-danger={entry.danger === true ? "" : undefined}
      onClick={() => {
        entry.onSelect();
        onClose();
      }}
      onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
      className={`h-8 gap-[9px] rounded-[7px] px-[9px] text-[13px] ${menuRowClass(entry)}`}
    >
      <MenuItemContent entry={entry} />
    </button>
  );
}

/** The menu of a right click, at the pointer. For a button, use `PopMenu` with the same entries. */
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
      if (menuRef.current?.contains(target) !== false || togglesMenu) return;
      const isOnNotice = target instanceof Element && target.closest(NOTICES) !== null;
      if (event.button === 0 && !isOnNotice) ignoreClickOfThisPress();
      onCloseRef.current();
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
    const onDismiss = () => onCloseRef.current();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener(DISMISS_MENUS_EVENT, onDismiss);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener(DISMISS_MENUS_EVENT, onDismiss);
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

  const tallestHeight = items.length * MAX_ROW_HEIGHT + 16;
  const clampedX = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
  const clampedY = Math.max(8, Math.min(y, window.innerHeight - tallestHeight - 8));

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      aria-label={ariaLabel}
      onKeyDown={handleMenuKeyDown}
      onPointerLeave={(event) => event.currentTarget.focus({ preventScroll: true })}
      style={{
        left: `${String(clampedX)}px`,
        top: `${String(clampedY)}px`,
        width: `${String(MENU_WIDTH)}px`,
        maxHeight: `calc(100vh - ${String(clampedY + 8)}px)`,
      }}
      className="airdust-no-drag airdust-popover-enter airdust-pop fixed isolate z-50 overflow-y-auto p-[5px] outline-none"
    >
      <HeaderCover />
      <HoverGlide rows='[role^="menuitem"]' className="rounded-[7px] bg-soft" follows="focus" />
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
