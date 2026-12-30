import type { OwnPresenceView } from "@airdust/contracts";

import { describeShown } from "../../lib/ownPresence.ts";
import type { Clock } from "../../lib/useClock.ts";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { PresenceDot } from "./PresenceDot.tsx";

/** What people see of the owner on each account. */
export function PresenceAccounts(props: { readonly view: OwnPresenceView; readonly clock: Clock }) {
  const { view, clock } = props;
  return (
    <section aria-label="What people see">
      <h3 className="px-2.5 pt-2 pb-1 text-[12.5px] text-ink-muted">What people see</h3>
      <ul>
        {view.accounts.map((account) => {
          const shown = describeShown(account, view, clock);
          return (
            <li key={account.accountId} className="flex h-[36px] items-center gap-3 px-2.5">
              <SourceBrandIcon kind={account.source} size={17} />
              <span className="max-w-[45%] min-w-0 shrink-0 truncate text-[13.5px] font-medium">
                {account.label}
              </span>
              <span className="ml-auto flex min-w-0 items-center gap-2 text-[13px] text-ink-secondary">
                <PresenceDot shows={account.isWaiting ? "offline" : account.shows} />
                <span className="truncate" title={shown}>
                  {shown}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
