import { Plug } from "lucide-react";
import { useState } from "react";

import type { AgentRights } from "@airdust/contracts";
import { isWidened } from "@airdust/shared/agentRights";

import { askQuestion, listRequestedRights, type WaitingRequest } from "../lib/accessRequests.ts";
import { groupAccounts } from "../lib/accountGroups.ts";
import { findClientLogo, previewChange } from "../lib/agentAccess.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { AgentAccounts } from "./AgentAccounts.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

type Answer = "approve" | "decline";

function UnknownAccounts({ names }: { readonly names: ReadonlyArray<string> }) {
  if (names.length === 0) return null;
  return (
    <p className="mt-3 text-[13.5px] leading-5 break-words text-ink-muted">
      It also asked for {names.map((name) => `“${name}”`).join(", ")}, which is not in Airdust.
    </p>
  );
}

function AnswerButtons(props: {
  readonly canApprove: boolean;
  readonly onAnswer: (answer: Answer) => Promise<unknown>;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const give = (answer: Answer) => {
    setIsBusy(true);
    void props.onAnswer(answer).finally(() => setIsBusy(false));
  };
  return (
    <div className="mt-[22px] flex gap-1.5">
      <ActionButton disabled={isBusy || !props.canApprove} onClick={() => give("approve")}>
        Approve
      </ActionButton>
      <ActionButton
        tone="ghost"
        className="text-ink!"
        disabled={isBusy}
        onClick={() => give("decline")}
      >
        Decline
      </ActionButton>
    </div>
  );
}

/** One question of an agent: what it would get, each part with a switch, and a yes or a no. */
export function AccessRequestPane(props: {
  readonly waiting: WaitingRequest;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly onApprove: (requestId: string, rights: AgentRights) => Promise<unknown>;
  readonly onDecline: (requestId: string) => Promise<unknown>;
}) {
  const { waiting, accounts } = props;
  const { request, agent, before } = waiting;
  const [rights, setRights] = useState(request.wanted);
  const groups = groupAccounts(accounts);
  const requested = listRequestedRights(waiting, groups, rights);
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-hairline px-6">
        <h2 className="min-w-0 truncate text-[16px] font-[650] tracking-[-0.01em] text-ink">
          {agent === undefined ? "Request to connect" : "Request for more access"}
        </h2>
        <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
          {formatPastTime(request.askedAt)}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-[min(64px,8vh)]">
        <div className="mx-auto max-w-[600px]">
          {agent === undefined ? (
            <Plug size={36} strokeWidth={1.7} className="-ml-1.5 text-ink" aria-hidden="true" />
          ) : (
            <SourceBrandIcon kind={findClientLogo(agent.client)} size={40} />
          )}
          <h3 className="mt-[18px] text-[26px] leading-[33px] font-[650] tracking-[-0.022em] text-balance break-words text-ink">
            {askQuestion(waiting, groups)}
          </h3>
          <p className="mt-2.5 text-[14.5px] leading-[21px] text-pretty break-words text-ink-muted">
            Its reason: “{request.reason}”
          </p>
          {requested.length > 0 && (
            <div className="mt-[26px] rounded-[12px] bg-soft px-5 pt-[18px] pb-2.5">
              <p className="text-[13px] leading-[18px] font-medium text-ink-muted">
                {agent === undefined ? "If you approve, it can" : "If you approve, it can also"}
              </p>
              {requested.map(({ right, title, detail, groups: offered }) => (
                <section key={right} aria-label={title} className="mt-3 not-first-of-type:mt-4">
                  <h4 className="text-[16px] leading-[23px] font-semibold tracking-[-0.01em] text-ink">
                    {title}
                  </h4>
                  {detail !== undefined && (
                    <p className="mt-px text-[13.5px] leading-5 text-ink-muted">{detail}</p>
                  )}
                  <AgentAccounts
                    place="pane"
                    right={right}
                    groups={offered}
                    allowedIds={offered
                      .flatMap(({ accounts: inGroup }) => inGroup.map(({ id }) => id))
                      .filter((id) => rights[right].includes(id))}
                    isDisabled={false}
                    onChange={(accountIds, enabled) =>
                      setRights(previewChange(rights, { right, accountIds, enabled }, accounts))
                    }
                  />
                </section>
              ))}
            </div>
          )}
          <UnknownAccounts names={request.unknownAccounts} />
          <AnswerButtons
            canApprove={isWidened(before, rights)}
            onAnswer={(answer) =>
              answer === "approve"
                ? props.onApprove(request.id, rights)
                : props.onDecline(request.id)
            }
          />
          <p className="mt-3.5 text-[13px] leading-[19px] text-ink-muted">
            {agent === undefined
              ? "Airdust can’t check who is asking. Approve only if you just asked an agent to connect."
              : "Nothing changes until you approve."}
          </p>
        </div>
      </div>
    </main>
  );
}
