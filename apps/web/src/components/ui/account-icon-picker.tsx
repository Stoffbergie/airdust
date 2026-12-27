import { useState } from "react";

import type { MailProvider } from "@airdust/contracts";

import { PopPanel } from "./pop-panel.tsx";
import { ACCOUNT_ICON_OPTIONS, AccountGlyph } from "./source-icons.tsx";

/** Picks the icon of an account. No icon stands for the logo of its provider, or the envelope. */
export function AccountIconPicker(props: {
  readonly value: string;
  readonly provider: MailProvider | undefined;
  readonly accountAddress: string;
  readonly onChange: (icon: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { provider } = props;
  const pickedId = props.value === "" && provider === undefined ? "mail" : props.value;
  const options =
    provider === undefined
      ? ACCOUNT_ICON_OPTIONS
      : [{ id: "", label: "Logo of the provider" }, ...ACCOUNT_ICON_OPTIONS];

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
          <AccountGlyph icon={props.value} provider={provider} size={16} className="shrink-0" />
        </button>
      }
    >
      {options.map((opt) => (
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
            pickedId === opt.id
              ? "bg-surface-selected text-ink"
              : "text-ink-muted hover:bg-surface-hover hover:text-ink"
          }`}
        >
          <AccountGlyph icon={opt.id} provider={provider} size={14} className="shrink-0" />
        </button>
      ))}
    </PopPanel>
  );
}
