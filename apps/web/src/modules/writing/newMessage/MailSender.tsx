import type { RefObject } from "react";

import { AccountGlyph } from "../../../ui/icons/source-icons.tsx";
import { PopMenu } from "../../../ui/popups/pop-menu.tsx";
import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";

const TEXT = "inline-flex h-7 min-w-0 items-center gap-1.5 px-2 text-[13px] text-ink-muted";

function describeSender(sender: AccountSummary | undefined): string {
  if (sender === undefined) return "Choose who it is from";
  const { label, address } = sender;
  return label === "" || label === address ? `from ${address}` : `from ${label}, ${address}`;
}

/** The account a mail goes out from, beside the tools. Pressing it lists the others. */
export function MailSender(props: {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly sender: AccountSummary | undefined;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onChange: (accountId: string) => void;
}) {
  const { mailAccounts, sender } = props;
  const text = <span className="truncate">{describeSender(sender)}</span>;
  if (sender !== undefined && mailAccounts.length < 2) return <span className={TEXT}>{text}</span>;
  return (
    <PopMenu
      label="Send from"
      side="top"
      align="end"
      widthClass="w-[340px]"
      trigger={
        <button
          ref={props.buttonRef}
          type="button"
          className={`airdust-press cursor-pointer rounded-[8px] hover:bg-soft hover:text-ink aria-expanded:bg-soft aria-expanded:text-ink ${TEXT}`}
        >
          {text}
        </button>
      }
      items={mailAccounts.map((account) => ({
        type: "item",
        id: account.id,
        label: account.label || account.address,
        note: account.label === account.address ? undefined : account.address,
        icon: <AccountGlyph icon={account.icon} provider={account.mailProvider} size="medium" />,
        isChosen: account.id === sender?.id,
        onSelect: () => props.onChange(account.id),
      }))}
    />
  );
}
