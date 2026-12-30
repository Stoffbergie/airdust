import type { OwnPresenceAccount, OwnPresenceView } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/chatSources";

import { describeShown, findDot } from "../../lib/ownPresence.ts";
import type { Clock } from "../../lib/useClock.ts";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { PresenceDot } from "./PresenceDot.tsx";

const APPS: ReadonlyArray<OwnPresenceAccount["source"]> = ["teams", "slack"];

function ShownAccounts(props: {
  readonly source: OwnPresenceAccount["source"];
  readonly view: OwnPresenceView;
  readonly clock: Clock;
}) {
  const { source, view, clock } = props;
  const accounts = view.accounts.filter((account) => account.source === source);
  if (accounts.length === 0) return null;
  return (
    <section aria-label={CHAT_SOURCE_NAMES[source]} className="flex gap-3 px-2.5 py-1">
      <span className="flex h-8 w-5 shrink-0 items-center justify-center">
        <SourceBrandIcon kind={source} size={17} />
      </span>
      <ul className="min-w-0 flex-1">
        {accounts.map((account) => {
          const shown = describeShown(account, view, clock);
          return (
            <li key={account.accountId} className="flex h-8 items-center gap-3">
              <span
                className="max-w-[55%] min-w-0 shrink-0 truncate text-[13.5px] font-medium"
                title={account.label}
              >
                {account.label}
              </span>
              <span className="ml-auto flex min-w-0 items-center gap-2 text-[13px] text-ink-secondary">
                <PresenceDot shows={findDot(account)} />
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

/** What people see of the owner on each account, by app. */
export function PresenceAccounts(props: { readonly view: OwnPresenceView; readonly clock: Clock }) {
  return (
    <section aria-label="What people see">
      <h3 className="px-2.5 pt-2 pb-1 text-[12.5px] text-ink-muted">What people see</h3>
      {APPS.map((source) => (
        <ShownAccounts key={source} source={source} {...props} />
      ))}
    </section>
  );
}
