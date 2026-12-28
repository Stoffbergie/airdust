import { Cloud } from "lucide-react";

import { isChatSource } from "@airdust/shared/chatSources";

import type { AccountGroup } from "../../lib/accountGroups.ts";
import type { AccountSummary } from "../../lib/workspaceTypes.ts";
import { SourceBrandIcon } from "./source-brand-icon.tsx";
import { AccountGlyph } from "./source-icons.tsx";

const QUIET_ICON = "shrink-0 text-ink-muted";

/** The icon a person knows an account by. */
export function AccountGroupIcon({ group }: { readonly group: AccountGroup }) {
  const [first] = group.accounts;
  if (first?.source === "mail") {
    return (
      <AccountGlyph
        icon={first.icon}
        provider={first.mailProvider}
        size={18}
        className={QUIET_ICON}
      />
    );
  }
  if (isChatSource(first?.source)) {
    return <SourceBrandIcon kind={first.source} size={20} />;
  }
  return <Cloud size={19} strokeWidth={1.85} className={QUIET_ICON} />;
}

/** The icon of the app that shows an account. */
export function AppIcon(props: {
  readonly source: AccountSummary["source"];
  readonly size: number;
}) {
  const { source, size } = props;
  if (source === "whatsapp" || source === "safari") {
    return <AccountGlyph size={size} className={QUIET_ICON} />;
  }
  return <SourceBrandIcon kind={source} size={size} />;
}
