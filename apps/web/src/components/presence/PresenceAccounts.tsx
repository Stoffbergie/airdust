import { ChevronDown, ChevronRight } from "lucide-react";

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
    <section aria-label={CHAT_SOURCE_NAMES[source]} className="px-2.5 py-1">
      <ul>
        {accounts.map((account) => {
          const shown = describeShown(account, view, clock);
          return (
            <li key={account.accountId} className="flex h-8 items-center gap-3">
              <span className="flex w-5 shrink-0 justify-center">
                <SourceBrandIcon kind={source} size={17} />
              </span>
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

/** What people see of the owner on each account, by app. Folded until it is asked for. */
export function PresenceAccounts(props: {
  readonly view: OwnPresenceView;
  readonly clock: Clock;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const { view, clock, isOpen } = props;
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <section aria-label="What people see">
      <h3>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={props.onToggle}
          className="flex h-[38px] w-full cursor-pointer items-center justify-between rounded-[9px] px-2.5 text-left text-[12.5px] text-ink-muted transition-colors hover:bg-surface-hover"
        >
          What people see
          <Chevron size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </h3>
      {isOpen &&
        APPS.map((source) => (
          <ShownAccounts key={source} source={source} view={view} clock={clock} />
        ))}
    </section>
  );
}
