import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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

function CustomSelectList(props: {
  readonly value: string;
  readonly options: ReadonlyArray<CustomSelectOption>;
  readonly ariaLabel: string;
  readonly onPick: (value: string) => void;
}) {
  return (
    <div
      role="listbox"
      aria-label={props.ariaLabel}
      className="airdust-popover-enter absolute right-0 left-0 z-50 mt-1 max-h-[220px] overflow-y-auto rounded-[9px] border border-hairline bg-[var(--sheet-canvas)] p-1 shadow-[var(--shadow-popover)]"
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
    </div>
  );
}

/** Custom accessible dropdown selector replacing native `<select>` across Airdust. */
export function CustomSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select…",
  className = "",
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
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
      {open && (
        <CustomSelectList
          value={value}
          options={options}
          ariaLabel={ariaLabel}
          onPick={(next) => {
            onChange(next);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
