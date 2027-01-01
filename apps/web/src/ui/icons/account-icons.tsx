import { isChatSource } from "@airdust/shared/accounts/chatSources";

import type { AccountGroup } from "../../modules/accounts/accountGroups.ts";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { Icon } from "./icon.tsx";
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
        size="large"
        className={QUIET_ICON}
      />
    );
  }
  if (isChatSource(first?.source)) {
    return <SourceBrandIcon kind={first.source} size={20} />;
  }
  return <Icon name="cloud" size="large" className={QUIET_ICON} />;
}

/** The icon of the app that shows an account. */
export function AppIcon(props: {
  readonly source: AccountSummary["source"];
  readonly size: number;
}) {
  const { source, size } = props;
  if (source === "safari") {
    return <AccountGlyph size="large" className={QUIET_ICON} />;
  }
  return <SourceBrandIcon kind={source} size={size} />;
}
