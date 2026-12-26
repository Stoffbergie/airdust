import { Trash2 } from "lucide-react";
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
  readonly onStartAnother: (() => void) | undefined;
}) {
  const { mailAccounts } = props;
  return (
    <header className="flex min-h-[54px] shrink-0 items-center gap-2 border-b border-hairline py-[9px] pr-[18px] pl-6">
      <h2 className="shrink-0 text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink">
        New message
      </h2>
      {props.onStartAnother !== undefined && (
        <ActionButton tone="ghost" size="sm" onClick={props.onStartAnother}>
          Start another
        </ActionButton>
      )}
      <div className="ml-auto flex min-w-0 justify-end">
        {mailAccounts.length === 0 ? (
          <span className="text-[13px] text-ink-muted">No mail account is switched on</span>
        ) : (
          <SoftChoices
            label="Send from"
            groupRef={props.accountsRef}
            value={props.accountId ?? null}
            options={mailAccounts.map(({ id, label, address }) => ({
              id,
              name: label || address,
              title: `From ${address}`,
              picture: <SourceBrandIcon kind="mail" size={18} />,
            }))}
            onChange={props.onChangeAccount}
          />
        )}
      </div>
      <span aria-hidden="true" className="mx-1 h-[18px] w-px shrink-0 bg-hairline-strong" />
      <IconButton label="Discard" onClick={props.onDiscard}>
        <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />
      </IconButton>
    </header>
  );
}
