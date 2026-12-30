import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import type { FailureNotice } from "../lib/notices.ts";
import type { AgentDraftDetailView } from "../lib/workspaceTypes.ts";
import { ReactionEmoji } from "./ReactionEmoji.tsx";
import { ActionButton } from "./ui/action-button.tsx";

const openNothing = () => undefined;

/** Asks whether an agent may react to the message above it, or take its reaction back. */
export function AgentReactionBody(props: {
  readonly revision: number;
  readonly draft: AgentDraftDetailView;
  readonly reaction: NonNullable<AgentDraftDetailView["reaction"]>;
  readonly allowSend: boolean;
  readonly isApproving: boolean;
  readonly failure: FailureNotice | undefined;
  readonly problem: string | undefined;
  readonly onEnableSend: () => void;
  readonly onDiscard: () => void;
  readonly onApprove: () => void;
}) {
  const { draft, reaction, allowSend, problem } = props;
  const failure = problem === undefined ? props.failure : undefined;
  const isFault = failure?.report !== undefined;
  return (
    <ChatPersonContext
      value={{
        channelId: draft.channelId ?? "",
        accountId: draft.accountId,
        revision: props.revision,
        onOpenChat: openNothing,
      }}
    >
      <div className="shrink-0 px-6 pt-2 pb-5">
        <div className="flex items-center gap-1.5 rounded-[16px] bg-[var(--composer-bg)] py-3 pr-3 pl-4">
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
    </ChatPersonContext>
  );
}
