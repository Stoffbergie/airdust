import { Check, ChevronDown } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** One selectable option in `CustomSelect`. */
export interface CustomSelectOption {
  readonly value: string;
  readonly label: string;
  readonly sublabel?: string | undefined;
  readonly colorDot?: string | undefined;
}

interface CustomSelectProps {
  readonly value: string;
  readonly options: ReadonlyArray<CustomSelectOption>;
  readonly onChange: (value: string) => void;
  readonly ariaLabel: string;
  readonly placeholder?: string | undefined;
  readonly className?: string | undefined;
}

interface MenuCoords {
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

function CustomSelectList(props: {
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly coords: MenuCoords;
  readonly value: string;
  readonly options: ReadonlyArray<CustomSelectOption>;
  readonly ariaLabel: string;
  readonly onPick: (value: string) => void;
}) {
  return createPortal(
    <div
      ref={props.listRef}
      role="listbox"
      aria-label={props.ariaLabel}
      style={{
        left: `${String(props.coords.left)}px`,
        top: `${String(props.coords.top)}px`,
        width: `${String(props.coords.width)}px`,
      }}
      className="airdust-no-drag airdust-popover-enter fixed z-[60] max-h-[220px] overflow-y-auto rounded-[9px] border border-hairline bg-[var(--sheet-canvas)] p-1 shadow-[var(--shadow-popover)]"
    >
      {props.options.map((opt) => {
        const isSelected = opt.value === props.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="option"
            aria-selected={isSelected}
            onClick={() => props.onPick(opt.value)}
            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
              isSelected
                ? "bg-surface-selected font-medium text-ink"
                : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              {opt.colorDot !== undefined && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: opt.colorDot }}
                  aria-hidden="true"
                />
              )}
              <span className="truncate">{opt.label}</span>
              {opt.sublabel !== undefined && (
                <span className="shrink-0 text-[11px] text-ink-muted">{opt.sublabel}</span>
              )}
            </span>
            {isSelected && <Check size={13} strokeWidth={2.3} className="shrink-0 text-ink" />}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

function useDismissSelect(
  open: boolean,
  triggerRef: RefObject<HTMLButtonElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) return;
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
    const onScroll = (event: Event) => {
      if (listRef.current?.contains(event.target as Node)) return;
      onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, triggerRef, listRef, onClose]);
}

/** Custom accessible portaled dropdown selector replacing native `<select>` across Airdust. */
export function CustomSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select…",
  className = "",
}: CustomSelectProps) {
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selected = options.find((opt) => opt.value === value);
  const open = coords !== null;

  useDismissSelect(open, triggerRef, listRef, () => setCoords(null));

  const toggleOpen = () => {
    if (open) {
      setCoords(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    const width = Math.max(rect.width, 140);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const estHeight = Math.min(220, options.length * 32 + 12);
    const belowTop = rect.bottom + 4;
    const top =
      belowTop + estHeight > window.innerHeight - 8
        ? Math.max(8, rect.top - estHeight - 4)
        : belowTop;
    setCoords({ left, top, width });
  };

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleOpen}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] border border-hairline-strong bg-surface-subtle px-2.5 py-1.5 text-left text-[12.5px] text-ink transition-colors hover:bg-surface-hover"
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          {selected?.colorDot !== undefined && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: selected.colorDot }}
              aria-hidden="true"
            />
          )}
          <span className="truncate">{selected?.label ?? placeholder}</span>
        </span>
        <ChevronDown
          size={13.5}
          strokeWidth={2}
          className={`shrink-0 text-ink-muted transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {coords !== null && (
        <CustomSelectList
          listRef={listRef}
          coords={coords}
          value={value}
          options={options}
          ariaLabel={ariaLabel}
          onPick={(next) => {
            onChange(next);
            setCoords(null);
          }}
        />
      )}
    </div>
  );
}
