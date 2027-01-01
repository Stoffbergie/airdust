import type { ReactNode } from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import type { FailureNotice } from "../../../window/notices.ts";
import type { AgentDraftDetailView } from "../../../workspace/workspaceTypes.ts";
import { ReactionEmoji } from "../../emoji/ReactionEmoji.tsx";

/** Asks whether an agent may react to a message, or take a reaction back. */
export function AgentReactionBody(props: {
  readonly byline: ReactNode;
  readonly reaction: NonNullable<AgentDraftDetailView["reaction"]>;
  readonly allowSend: boolean;
  readonly isApproving: boolean;
  readonly failure: FailureNotice | undefined;
  readonly problem: string | undefined;
  readonly onEnableSend: () => void;
  readonly onDiscard: () => void;
  readonly onApprove: () => void;
}) {
  const { reaction, allowSend, problem } = props;
  const failure = problem === undefined ? props.failure : undefined;
  const isFault = failure?.report !== undefined;
  return (
    <div className="shrink-0 px-6 pt-2 pb-5">
      <div className="rounded-[16px] bg-[var(--composer-bg)]">
        {props.byline}
        <div className="flex items-center gap-1.5 py-3 pr-3 pl-4">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-[15px] text-ink">
            {reaction.isOn ? "React with" : "Take back"}
            <ReactionEmoji emoji={reaction.emoji} />
            {problem !== undefined && (
              <span className="truncate text-[12.5px] text-ink-muted">{problem}</span>
            )}
            {failure !== undefined && (
              <span
                role="alert"
                className={`min-w-0 text-[13px] leading-[17px] ${isFault ? "text-danger" : "text-ink-muted"}`}
              >
                {failure.text}
              </span>
            )}
          </p>
          {isFault ? (
            <ActionButton tone="soft" data-notice-action onClick={failure.report}>
              Report
            </ActionButton>
          ) : (
            <ActionButton tone="ghost" onClick={props.onDiscard}>
              Discard
            </ActionButton>
          )}
          {allowSend ? (
            <ActionButton
              disabled={props.isApproving || problem !== undefined}
              onClick={props.onApprove}
            >
              {isFault ? "Try again" : "Approve"}
            </ActionButton>
          ) : (
            <ActionButton onClick={props.onEnableSend}>Turn on sending</ActionButton>
          )}
        </div>
      </div>
    </div>
  );
}
