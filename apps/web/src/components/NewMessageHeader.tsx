import { Trash2, X } from "lucide-react";
import type { RefObject } from "react";

import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

/** What the new message goes out from, and the way to throw it away. All accounts stay in sight. */
export function NewMessageHeader(props: {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly accountId: string | undefined;
  readonly accountsRef: RefObject<HTMLDivElement | null>;
  readonly onChangeAccount: (accountId: string) => void;
  readonly onDiscard: () => void;
  readonly onClose: () => void;
  readonly onStartAnother: (() => void) | undefined;
}) {
  const { mailAccounts } = props;
  const labelCounts = new Map<string, number>();
  for (const { label, address } of mailAccounts) {
    const key = (label || address).toLowerCase();
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }
  return (
    <header className="airdust-drag-region flex min-h-[54px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-hairline py-[9px] pr-[18px] pl-6">
      <h2 className="shrink-0 text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink">
        New message
      </h2>
      {props.onStartAnother !== undefined && (
        <ActionButton tone="ghost" size="sm" onClick={props.onStartAnother}>
          Start another
        </ActionButton>
      )}
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
        <div className="-m-1 flex max-h-28 max-w-full justify-end overflow-y-auto p-1">
          {mailAccounts.length === 0 ? (
            <span className="text-[13px] text-ink-muted">No mail account is switched on</span>
          ) : (
            <SoftChoices
              label="Send from"
              groupRef={props.accountsRef}
              value={props.accountId ?? null}
              options={mailAccounts.map(({ id, label, address }) => {
                const display = label || address;
                const isDuplicate = (labelCounts.get(display.toLowerCase()) ?? 0) > 1;
                return {
                  id,
                  name: isDuplicate && label ? `${label} (${address})` : display,
                  title: `From ${address}`,
                  picture: <SourceBrandIcon kind="mail" size={18} />,
                };
              })}
              onChange={props.onChangeAccount}
            />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span aria-hidden="true" className="mx-1 h-[18px] w-px shrink-0 bg-hairline-strong" />
          <IconButton label="Discard" onClick={props.onDiscard}>
            <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
          <IconButton label="Close" onClick={props.onClose}>
            <X size={16} strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </header>
  );
}
