import { type RefObject, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ACCOUNT_ICON_OPTIONS, AccountGlyph } from "./source-icons.tsx";

const PICKER_WIDTH = 176;
const PICKER_HEIGHT = 82;

function useDismissPopover(
  open: boolean,
  triggerRef: RefObject<HTMLButtonElement | null>,
  popoverRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        onClose();
      }
    };
    const onScroll = () => onClose();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, triggerRef, popoverRef, onClose]);
}

/** Portaled popover picker for selecting an independent account icon without scroll clipping. */
export function AccountIconPicker(props: {
  readonly value: string;
  readonly accountAddress: string;
  readonly onChange: (icon: string) => void;
}) {
  const [pos, setPos] = useState<{ readonly left: number; readonly top: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  useDismissPopover(open, triggerRef, popoverRef, () => setPos(null));

  const toggleOpen = () => {
    if (open) {
      setPos(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - PICKER_WIDTH - 8));
    const belowTop = rect.bottom + 4;
    const top =
      belowTop + PICKER_HEIGHT > window.innerHeight - 8
        ? Math.max(8, rect.top - PICKER_HEIGHT - 4)
        : belowTop;
    setPos({ left, top });
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-label={`Choose icon for ${props.accountAddress}`}
        aria-expanded={open}
        title="Choose account icon"
        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] border border-hairline bg-[var(--sheet-canvas)] text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink"
      >
        <AccountGlyph icon={props.value} size={13.5} className="shrink-0" />
      </button>
      {pos !== null &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              left: `${String(pos.left)}px`,
              top: `${String(pos.top)}px`,
              width: `${String(PICKER_WIDTH)}px`,
            }}
            className="airdust-no-drag airdust-popover-enter fixed z-[60] grid grid-cols-5 gap-1 rounded-[9px] border border-hairline bg-[var(--sheet-canvas)] p-1.5 shadow-[var(--shadow-popover)]"
          >
            {ACCOUNT_ICON_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.label}
                aria-label={opt.label}
                onClick={() => {
                  props.onChange(opt.id);
                  setPos(null);
                }}
                className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-colors ${
                  props.value === opt.id
                    ? "bg-surface-selected text-ink"
                    : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                }`}
              >
                <AccountGlyph icon={opt.id} size={14} className="shrink-0" />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
