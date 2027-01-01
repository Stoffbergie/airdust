import type { ReactNode } from "react";

import type { AgentRights } from "@airdust/contracts";

import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { groupAccounts, joinSideCalendars } from "../accounts/accountGroups.ts";
import { describeGrant, listRequested, type WaitingRequest } from "./accessRequests.ts";
import { previewChange } from "./agentAccess.ts";
import { ReachRow } from "./ReachRow.tsx";

function UnknownAccounts({ names }: { readonly names: ReadonlyArray<string> }) {
  if (names.length === 0) return null;
  return (
    <p className="mt-3 mb-2 text-[13.5px] leading-5 break-words text-ink-muted">
      It also asked for {names.map((name) => `“${name}”`).join(", ")}, which is not in Airdust.
    </p>
  );
}

/** What one agent would get, each account with one choice. */
export function RequestedReach(props: {
  readonly waiting: WaitingRequest;
  readonly rights: AgentRights;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly isDisabled: boolean;
  /** Whether nothing else is asked, so that it says nothing here when it asks for nothing known. */
  readonly isOnly: boolean;
  /** Which agent this is about, or what follows. */
  readonly heading: ReactNode;
  readonly onChange: (rights: AgentRights) => void;
}) {
  const { waiting, rights, accounts } = props;
  const { request, before } = waiting;
  const requested = joinSideCalendars(listRequested(waiting, groupAccounts(accounts)));
  const unknownAccounts = <UnknownAccounts names={request.unknownAccounts} />;
  return (
    <div>
      {(requested.length > 0 || !props.isOnly) && (
        <section
          aria-label={props.isOnly ? undefined : request.name}
          className="rounded-[12px] bg-soft px-5 pt-[18px] pb-2.5"
        >
          {props.heading}
          <p className="mt-px mb-1 text-[13.5px] leading-5 text-ink-muted">
            {describeGrant(waiting, rights)}
          </p>
          <div className="*:last:border-b-0">
            {requested.map((group) => (
              <ReachRow
                key={group.key}
                group={group}
                rights={rights}
                limits={{ before, wanted: request.wanted }}
                isDisabled={props.isDisabled}
                onChange={(change) => props.onChange(previewChange(rights, change, accounts))}
              />
            ))}
          </div>
          {!props.isOnly && unknownAccounts}
        </section>
      )}
      {props.isOnly && unknownAccounts}
    </div>
  );
}
