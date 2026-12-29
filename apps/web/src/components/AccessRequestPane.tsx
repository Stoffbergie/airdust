import { useState } from "react";

import type { AgentIcon, AgentRights } from "@airdust/contracts";
import { isWidened } from "@airdust/shared/agentRights";

import {
  askQuestion,
  keepShown,
  describeGrant,
  listRequested,
  type WaitingRequest,
} from "../lib/accessRequests.ts";
import { groupAccounts, joinSideCalendars } from "../lib/accountGroups.ts";
import { previewChange } from "../lib/agentAccess.ts";
import { formatPastTime } from "../lib/pastTime.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { ReachRow } from "./ReachRow.tsx";
import { RequestIcon } from "./RequestIcon.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { AgentMark } from "./ui/agent-mark.tsx";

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
  readonly isBusy: boolean;
  readonly onAnswer: (answer: Answer) => void;
}) {
  const { isBusy, onAnswer } = props;
  return (
    <div className="mt-[22px] flex gap-1.5">
      <ActionButton disabled={isBusy || !props.canApprove} onClick={() => onAnswer("approve")}>
        Approve
      </ActionButton>
      <ActionButton
        tone="ghost"
        className="text-ink!"
        disabled={isBusy}
        onClick={({ detail: clicksInARow }) => {
          if (clicksInARow <= 1) onAnswer("decline");
        }}
      >
        Decline
      </ActionButton>
    </div>
  );
}

/** One question of an agent: what it would get, each account with one choice, and a yes or a no. */
export function AccessRequestPane(props: {
  readonly waiting: WaitingRequest;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly onApprove: (
    requestId: string,
    rights: AgentRights,
    icon: AgentIcon | undefined,
  ) => Promise<unknown>;
  readonly onDecline: (requestId: string) => Promise<unknown>;
}) {
  const { waiting, accounts } = props;
  const { request, agent, before } = waiting;
  const [chosen, setChosen] = useState(request.wanted);
  const [icon, setIcon] = useState(request.icon);
  const [isBusy, setIsBusy] = useState(false);
  const rights = keepShown(chosen, request);
  const groups = groupAccounts(accounts);
  const requested = joinSideCalendars(listRequested(waiting, groups));
  const answerWith = (answer: Answer) => {
    setIsBusy(true);
    const given =
      answer === "approve"
        ? props.onApprove(request.id, rights, icon)
        : props.onDecline(request.id);
    void given.finally(() => setIsBusy(false));
  };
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
        <div className="mx-auto max-w-[660px]">
          {agent === undefined ? (
            <RequestIcon
              name={request.name}
              icon={icon}
              asked={request.icon}
              isDisabled={isBusy}
              onChange={setIcon}
            />
          ) : (
            <AgentMark agent={agent} size={52} />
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
                {agent === undefined ? "If you approve, it can reach" : "If you approve, it gets"}
              </p>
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
                    isDisabled={isBusy}
                    onChange={(change) => setChosen(previewChange(rights, change, accounts))}
                  />
                ))}
              </div>
            </div>
          )}
          <UnknownAccounts names={request.unknownAccounts} />
          <AnswerButtons
            canApprove={isWidened(before, rights)}
            isBusy={isBusy}
            onAnswer={answerWith}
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
