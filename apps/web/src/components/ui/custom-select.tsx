import { Select, SelectContent, SelectItem, SelectTrigger } from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";
import type { RefObject } from "react";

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
  readonly triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
}

/** Custom accessible top-layer dropdown selector replacing native `<select>` across Airdust. */
export function CustomSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select…",
  className = "",
  triggerRef,
}: CustomSelectProps) {
  const selected = options.find((opt) => opt.value === value);

  return (
    <div className={`relative ${className}`}>
      <Select
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") {
            onChange(next);
          }
        }}
      >
        <SelectTrigger
          ref={triggerRef}
          aria-label={ariaLabel}
          className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] border border-hairline-strong bg-surface-subtle px-2.5 py-1.5 text-left text-[12.5px] text-ink transition-colors hover:bg-surface-hover"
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
            {selected?.sublabel !== undefined && (
              <span className="flex-1 truncate text-[11px] text-ink-muted">
                {selected.sublabel}
              </span>
            )}
          </span>
          <ChevronDown
            size={13.5}
            strokeWidth={2}
            className="shrink-0 text-ink-muted transition-transform duration-150 group-data-[open]:rotate-180"
          />
        </SelectTrigger>
        <SelectContent
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="airdust-no-drag airdust-popover-enter z-[70] max-h-[220px] min-w-[max(var(--anchor-width,160px),160px)] overflow-y-auto rounded-[9px] border border-hairline bg-[var(--sheet-canvas)] p-1 text-ink shadow-[var(--shadow-popover)] outline-none"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <SelectItem
                key={opt.value}
                value={opt.value}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors outline-none data-[highlighted]:bg-surface-hover data-[highlighted]:text-ink ${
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
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}
