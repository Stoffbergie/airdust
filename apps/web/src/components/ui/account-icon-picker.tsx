import { useEffect, useRef, useState } from "react";

import { ACCOUNT_ICON_OPTIONS, AccountGlyph } from "./source-icons.tsx";

/** Compact popover picker for selecting an independent account icon. */
export function AccountIconPicker(props: {
  readonly value: string;
  readonly accountAddress: string;
  readonly onChange: (icon: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={`Choose icon for ${props.accountAddress}`}
        aria-expanded={open}
        title="Choose account icon"
        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] border border-hairline bg-[var(--sheet-canvas)] text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink"
      >
        <AccountGlyph icon={props.value} size={13.5} className="shrink-0" />
      </button>
      {open && (
        <div className="airdust-popover-enter absolute top-full left-0 z-50 mt-1 grid w-[176px] grid-cols-5 gap-1 rounded-[9px] border border-hairline bg-[var(--sheet-canvas)] p-1.5 shadow-[var(--shadow-popover)]">
          {ACCOUNT_ICON_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              title={opt.label}
              aria-label={opt.label}
              onClick={() => {
                props.onChange(opt.id);
                setOpen(false);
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
        </div>
      )}
    </div>
  );
}
