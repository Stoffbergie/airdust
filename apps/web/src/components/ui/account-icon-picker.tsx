import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState } from "react";

import { ACCOUNT_ICON_OPTIONS, AccountGlyph } from "./source-icons.tsx";

/** Top-layer popover picker for selecting an independent account icon inside modals and lists. */
export function AccountIconPicker(props: {
  readonly value: string;
  readonly accountAddress: string;
  readonly onChange: (icon: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`Choose icon for ${props.accountAddress}`}
        title="Choose account icon"
        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] border border-hairline bg-[var(--sheet-canvas)] text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink"
      >
        <AccountGlyph icon={props.value} size={13.5} className="shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="airdust-no-drag airdust-popover-enter z-[70] grid w-[176px] grid-cols-5 gap-1 rounded-[9px] border border-hairline bg-[var(--sheet-canvas)] p-1.5 shadow-[var(--shadow-popover)] outline-none"
      >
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
      </PopoverContent>
    </Popover>
  );
}
