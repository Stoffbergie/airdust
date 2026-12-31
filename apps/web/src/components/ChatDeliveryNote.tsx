import { findClientLogo } from "../lib/agentAccess.ts";
import {
  chatDraftKey,
  isSharedChatSend,
  sendChatMessageAgain,
  stopAgentMessage,
  takeBackChatMessage,
} from "../lib/chatDelivery.ts";
import { describeFailure, UNFORESEEN } from "../lib/notices.ts";
import { useSecondsLeft } from "../lib/useSecondsLeft.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatUntakenNote } from "./ChatUntakenNote.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const NOTE_ACTION = "cursor-pointer font-semibold text-ink hover:underline";

function describeReason(delivery: NonNullable<ChatEntry["delivery"]>): string {
  const { reason = "" } = delivery;
  return delivery.state === "uncertain" ? `This may not have arrived. ${reason}`.trim() : reason;
}

function describeAgentSend(sendsAt: number | undefined, secondsLeft: number): string {
  if (sendsAt === undefined) return "Waiting to send";
  if (secondsLeft === 0) return "Sending…";
  return `Sending in ${String(secondsLeft)} ${secondsLeft === 1 ? "second" : "seconds"}`;
}

/** A message that an agent sends without having asked, which can be stopped until it goes out. */
function AgentSendNote(props: {
  readonly outboxId: string;
  readonly name: string;
  readonly sendsAt?: number | undefined;
  /** Whether nothing holds it up, so that it leaves once its time is over. */
  readonly isOnItsWay: boolean;
}) {
  const secondsLeft = useSecondsLeft(props.sendsAt) ?? 0;
  const isLeaving = props.isOnItsWay && props.sendsAt !== undefined && secondsLeft === 0;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] leading-5 text-ink-muted">
      <span className="flex items-center gap-1.5">
        <SourceBrandIcon kind={findClientLogo(props.name)} size={13} />
        Written by {props.name}
      </span>
      <span className="tabular-nums">{describeAgentSend(props.sendsAt, secondsLeft)}</span>
      {!isLeaving && (
        <button
          type="button"
          className={NOTE_ACTION}
          onClick={() => void stopAgentMessage(props.outboxId)}
        >
          Undo
        </button>
      )}
    </div>
  );
}

/** Lets the person tell about a refusal that Airdust does not know, with only its code. */
function ReportRefusal({ code }: { readonly code: string | undefined }) {
  if (code === undefined) return null;
  const { report } = describeFailure(undefined, UNFORESEEN, `A message was refused (${code}).`);
  return (
    <button type="button" data-notice-action className={NOTE_ACTION} onClick={report}>
      Report
    </button>
  );
}

/** Says under a message that it was not delivered, with the ways out. Others show nothing. */
export function ChatDeliveryNote({ msg }: { readonly msg: ChatEntry }) {
  const { delivery } = msg;
  if (delivery?.sentBy !== undefined) {
    return (
      <AgentSendNote
        outboxId={delivery.outboxId}
        isOnItsWay={delivery.state === "sending"}
        {...delivery.sentBy}
      />
    );
  }
  if (delivery === undefined || delivery.state === "sending") return null;
  const { outboxId } = delivery;
  const draftKey = chatDraftKey(msg.channelId, msg.parentId);
  if (outboxId === "") return <ChatUntakenNote msg={msg} />;
  const cannotCancel = delivery.hasUploadedFiles === true;
  const isShared = delivery.isShared === true || isSharedChatSend(outboxId);
  const isUncertainRetry = delivery.isUncertainRetry === true;
  const takeBack = () =>
    void takeBackChatMessage(outboxId, isShared ? undefined : draftKey, {
      isUncertain: delivery.state === "uncertain",
      onlyPendingUndo: isUncertainRetry,
    });
  if (delivery.state === "waiting") {
    return (
      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] leading-5 text-ink-muted">
        <span>Waiting to send</span>
        {!cannotCancel && (
          <button type="button" className={NOTE_ACTION} onClick={takeBack}>
            {isShared || isUncertainRetry ? "Cancel" : "Edit"}
          </button>
        )}
      </div>
    );
  }
  const failureTone = delivery.state === "failed" ? "text-danger" : "text-ink-secondary";
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] leading-5 text-ink-muted">
      <span>
        {delivery.state !== "uncertain" && (
          <span className={`font-medium ${failureTone}`}>Not sent. </span>
        )}
        {describeReason(delivery)}
      </span>
      {delivery.canOnlyLook !== true && (
        <button
          type="button"
          className={NOTE_ACTION}
          onClick={() => void sendChatMessageAgain(outboxId)}
        >
          Send again
        </button>
      )}
      {!cannotCancel && (
        <button type="button" className={NOTE_ACTION} onClick={takeBack}>
          {isShared ? "Dismiss" : "Edit"}
        </button>
      )}
      <ReportRefusal code={delivery.refusalCode} />
    </div>
  );
}
