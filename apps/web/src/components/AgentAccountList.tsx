import { CalendarDays, CheckSquare, FileText } from "lucide-react";

import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { AccountGlyph } from "./ui/source-icons.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function describeAccount(acc: AccountSummary): {
  readonly primary: string;
  readonly secondary: string | undefined;
} {
  const label = acc.label.trim();
  const displayName = acc.displayName.trim();
  const address = UUID_LIKE_RE.test(acc.address.trim()) ? "" : acc.address.trim();
  const primary = label || displayName || address || "Account";
  const detail = acc.source === "calendar" ? displayName : address;
  const isRepeated = detail.toLowerCase() === primary.toLowerCase();
  const hasOwnName = acc.source === "calendar" || acc.source === "slack";
  if (!hasOwnName && !detail.includes("@")) {
    return { primary, secondary: undefined };
  }
  return { primary, secondary: isRepeated ? undefined : detail };
}

function AccountSourceIcon({ account }: { readonly account: AccountSummary }) {
  const className = "shrink-0 text-ink-muted";
  switch (account.source) {
    case "teams":
    case "slack":
      return <SourceBrandIcon kind={account.source} size={15} />;
    case "calendar":
      return <CalendarDays size={15} strokeWidth={1.85} className={className} />;
    case "notes":
      return <FileText size={15} strokeWidth={1.85} className={className} />;
    case "reminders":
      return <CheckSquare size={15} strokeWidth={1.85} className={className} />;
    case "mail":
    case "safari":
    case "whatsapp":
      return <AccountGlyph icon={account.icon} size={15} className={className} />;
  }
}

interface AgentAccountListProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly allowedIds: ReadonlyArray<string>;
  readonly disabled?: boolean | undefined;
  readonly onChange: (accountId: string, enabled: boolean) => void;
}

/** Switches deciding which accounts a connected assistant can read, private accounts last. */
export function AgentAccountList({
  accounts,
  allowedIds,
  disabled = false,
  onChange,
}: AgentAccountListProps) {
  const allowedSet = new Set(allowedIds);
  const available = accounts.filter(
    (acc) => (acc.enabled || allowedSet.has(acc.id)) && !isPlaceholderAccount(acc.id),
  );
  const ordered = [
    ...available.filter((acc) => !acc.isPersonal),
    ...available.filter((acc) => acc.isPersonal),
  ];
  if (ordered.length === 0) {
    return <div className="py-3 text-[13px] text-ink-muted">No accounts are set up yet.</div>;
  }
  return ordered.map((acc) => {
    const allowed = !disabled && allowedSet.has(acc.id);
    const { primary, secondary } = describeAccount(acc);
    const details = [
      secondary,
      acc.isPersonal ? "Private" : undefined,
      acc.enabled ? undefined : "Off now",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <div
        key={acc.id}
        className="flex items-center justify-between gap-3 border-b border-hairline py-[13px] last:border-b-0"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <AccountSourceIcon account={acc} />
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className={`truncate text-[14px] font-medium ${allowed ? "text-ink" : "text-ink-muted"}`}
            >
              {primary}
            </span>
            {details.length > 0 && (
              <span className="truncate text-[12.5px] text-ink-muted">{details}</span>
            )}
          </div>
        </div>
        <ToggleSwitch
          checked={allowed}
          disabled={disabled}
          onChange={(enabled) => onChange(acc.id, enabled)}
          label={details.length > 0 ? `${primary} ${details}` : primary}
        />
      </div>
    );
  });
}
