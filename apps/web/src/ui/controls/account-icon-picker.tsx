import { useState } from "react";

import type { MailProvider } from "@airdust/contracts";

import { ACCOUNT_ICON_OPTIONS, AccountGlyph } from "../icons/source-icons.tsx";
import { PopPanel } from "../popups/pop-panel.tsx";

/** Picks the icon of an account. The first choice is the logo of its provider, if known. */
export function AccountIconPicker(props: {
  readonly value: string;
  readonly provider: MailProvider | undefined;
  readonly accountAddress: string;
  readonly onChange: (icon: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <PopPanel
      label="Account icon"
      isOpen={open}
      onOpenChange={setOpen}
      className="grid w-[184px] grid-cols-5 gap-1 p-1.5"
      trigger={
        <button
          type="button"
          aria-label={`Choose icon for ${props.accountAddress}`}
          title="Choose account icon"
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-ink-secondary transition-colors hover:bg-soft hover:text-ink"
        >
          <AccountGlyph
            icon={props.value}
            provider={props.provider}
            size="medium"
            className="shrink-0"
          />
        </button>
      }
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
          <AccountGlyph icon={opt.id} provider={props.provider} size="small" className="shrink-0" />
        </button>
      ))}
    </PopPanel>
  );
}
