import { ChevronDown } from "lucide-react";
import type { RefObject } from "react";

import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { FieldRow } from "./ui/field-row.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";
import { AccountGlyph } from "./ui/source-icons.tsx";

function SenderGlyph(props: {
  readonly account: AccountSummary | undefined;
  readonly size: number;
}) {
  const { account, size } = props;
  return <AccountGlyph icon={account?.icon} provider={account?.mailProvider} size={size} />;
}

function SenderName({ account }: { readonly account: AccountSummary | undefined }) {
  if (account === undefined) return <span className="text-ink-muted">Choose who it is from</span>;
  const { label, address } = account;
  return (
    <>
      <span className="truncate font-medium text-ink">{label || address}</span>
      {label !== "" && label !== address && (
        <span className="min-w-0 truncate text-ink-muted">{address}</span>
      )}
    </>
  );
}

/** The account a new message goes out from. Pressing it lists the others, each with its own icon. */
export function NewMessageSender(props: {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly sender: AccountSummary | undefined;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onChange: (accountId: string) => void;
}) {
  const { mailAccounts, sender } = props;
  if (mailAccounts.length === 0) {
    return (
      <FieldRow icon={<SenderGlyph account={undefined} size={18} />}>
        <span className="px-1 text-[14px] text-ink-muted">No mail account is switched on</span>
      </FieldRow>
    );
  }
  return (
    <FieldRow icon={<SenderGlyph account={sender} size={18} />}>
      <PopMenu
        label="Send from"
        align="start"
        widthClass="w-[340px]"
        trigger={
          <button
            ref={props.buttonRef}
            type="button"
            aria-label={`From ${sender?.address ?? "nobody yet"}`}
            className="airdust-press -ml-1.5 inline-flex h-9 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-[14px] hover:bg-soft aria-expanded:bg-soft"
          >
            <SenderName account={sender} />
            <ChevronDown
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className="shrink-0 text-ink-muted"
            />
          </button>
        }
        items={mailAccounts.map((account) => ({
          type: "item",
          id: account.id,
          label: account.label || account.address,
          note: account.label === account.address ? undefined : account.address,
          icon: <SenderGlyph account={account} size={16} />,
          isChosen: account.id === sender?.id,
          onSelect: () => props.onChange(account.id),
        }))}
      />
    </FieldRow>
  );
}
