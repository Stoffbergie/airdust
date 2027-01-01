import { useState } from "react";

import { isWidened, NO_RIGHTS } from "@airdust/shared/agents/agentRights";

import { formatPastTime } from "../../ui/behaviour/pastTime.ts";
import { ActionButton } from "../../ui/controls/action-button.tsx";
import { HeaderWords } from "../../ui/header-words.tsx";
import { AgentMark } from "../../ui/icons/agent-mark.tsx";
import { AgentTile } from "../../ui/icons/agent-tile.tsx";
import type { AccountSummary } from "../../workspace/workspaceTypes.ts";
import { groupAccounts } from "../accounts/accountGroups.ts";
import {
  askQuestion,
  keepShown,
  type RequestAnswer,
  type RequestGroup,
  type WaitingRequest,
} from "./accessRequests.ts";
import { AgentIconPicker } from "./AgentIconPicker.tsx";
import { RequestedReach } from "./RequestedReach.tsx";
import { RequestIcon } from "./RequestIcon.tsx";

type Answer = "approve" | "decline";

function AnswerButtons(props: {
  readonly approval: string;
  readonly canApprove: boolean;
  readonly isBusy: boolean;
  readonly onAnswer: (answer: Answer) => void;
}) {
  const { isBusy, onAnswer } = props;
  return (
    <div className="mt-[22px] flex gap-1.5">
      <ActionButton disabled={isBusy || !props.canApprove} onClick={() => onAnswer("approve")}>
        {props.approval}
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

/** Names one of several agents, with the icon it asks for, which the person can change. */
function MemberHeading(props: {
  readonly name: string;
  readonly icon: RequestAnswer["icon"];
  readonly isDisabled: boolean;
  readonly onChangeIcon: (icon: RequestAnswer["icon"]) => void;
}) {
  const { name, icon } = props;
  return (
    <div className="mb-2 flex items-center gap-2.5">
      {icon !== undefined && <AgentTile icon={icon} size={28} />}
      <h4 className="min-w-0 flex-1 text-[16px] leading-[22px] font-[650] break-words text-ink">
        {name}
      </h4>
      <AgentIconPicker
        name={name}
        icon={icon}
        onChange={props.onChangeIcon}
        trigger={
          <button
            type="button"
            disabled={props.isDisabled}
            aria-label={`${icon === undefined ? "Choose" : "Change"} the icon of ${name}`}
            className="shrink-0 cursor-pointer text-[13px] font-medium text-ink-muted hover:text-ink"
          >
            {icon === undefined ? "Choose icon" : "Change icon"}
          </button>
        }
      />
    </div>
  );
}

function describeApproval(asked: number, given: number): string {
  if (asked === 1) return "Approve";
  if (given === 0) return "Connect";
  return given === asked ? `Connect all ${String(asked)}` : `Connect ${String(given)}`;
}

/**
 * What the person has chosen for each request so far. It starts with what was asked when they
 * opened it, so an account that comes up later is only given when they choose it.
 */
function useAnswers(group: RequestGroup) {
  const [chosen, setChosen] = useState(
    () =>
      new Map(
        group.map(({ request: { id, wanted, icon } }): readonly [string, RequestAnswer] => [
          id,
          { requestId: id, rights: wanted, icon },
        ]),
      ),
  );
  const read = ({ request }: WaitingRequest): RequestAnswer => {
    const answer = chosen.get(request.id);
    const rights = keepShown(answer?.rights ?? NO_RIGHTS, request);
    return { requestId: request.id, rights, icon: answer?.icon };
  };
  const change = (waiting: WaitingRequest, part: Partial<RequestAnswer>) =>
    setChosen(
      new Map(chosen).set(waiting.request.id, {
        ...read(waiting),
        ...chosen.get(waiting.request.id),
        ...part,
      }),
    );
  const given = group.flatMap((waiting) => {
    const answer = read(waiting);
    return isWidened(waiting.before, answer.rights) ? [answer] : [];
  });
  return { read, change, given };
}

/** What was asked in one go: what each agent would get, and one yes or no. */
export function AccessRequestPane(props: {
  readonly group: RequestGroup;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly onApprove: (answers: ReadonlyArray<RequestAnswer>) => Promise<unknown>;
  readonly onDecline: (requestId: string) => Promise<unknown>;
}) {
  const { group, accounts } = props;
  const [first] = group;
  const { request, agent } = first;
  const isSingle = group.length === 1;
  const [isBusy, setIsBusy] = useState(false);
  const answers = useAnswers(group);
  const answerWith = (answer: Answer) => {
    setIsBusy(true);
    const given =
      answer === "approve" ? props.onApprove(answers.given) : props.onDecline(request.id);
    void given.finally(() => setIsBusy(false));
  };
  return (
    <main className="airdust-sheet-canvas flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-hairline px-6">
        <h2 className="min-w-0 truncate text-[16px] font-[650] tracking-[-0.01em] text-ink">
          {agent === undefined ? "Request to connect" : "Request for more access"}
        </h2>
        <HeaderWords page={request.id} />
        <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">
          {formatPastTime(request.askedAt)}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-[min(64px,8vh)]">
        <div className="mx-auto max-w-[660px]">
          {isSingle && agent === undefined && (
            <RequestIcon
              name={request.name}
              icon={answers.read(first).icon}
              asked={request.icon}
              isDisabled={isBusy}
              onChange={(icon) => answers.change(first, { icon })}
            />
          )}
          {agent !== undefined && <AgentMark agent={agent} size={52} />}
          <h3 className="mt-[18px] text-[26px] leading-[33px] font-[650] tracking-[-0.022em] text-balance break-words text-ink first:mt-0">
            {isSingle
              ? askQuestion(first, groupAccounts(accounts))
              : `Let ${String(group.length)} agents connect?`}
          </h3>
          <p className="mt-2.5 text-[14.5px] leading-[21px] text-pretty break-words text-ink-muted">
            {isSingle ? "Its reason" : "The reason"}: “{request.reason}”
          </p>
          <div className="mt-[26px] flex flex-col gap-3">
            {group.map((waiting) => (
              <RequestedReach
                key={waiting.request.id}
                waiting={waiting}
                rights={answers.read(waiting).rights}
                accounts={accounts}
                isDisabled={isBusy}
                isOnly={isSingle}
                onChange={(rights) => answers.change(waiting, { rights })}
                heading={
                  isSingle ? (
                    <p className="text-[13px] leading-[18px] font-medium text-ink-muted">
                      {agent === undefined
                        ? "If you approve, it can reach"
                        : "If you approve, it gets"}
                    </p>
                  ) : (
                    <MemberHeading
                      name={waiting.request.name}
                      icon={answers.read(waiting).icon}
                      isDisabled={isBusy}
                      onChangeIcon={(icon) => answers.change(waiting, { icon })}
                    />
                  )
                }
              />
            ))}
          </div>
          <AnswerButtons
            approval={describeApproval(group.length, answers.given.length)}
            canApprove={answers.given.length > 0}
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
