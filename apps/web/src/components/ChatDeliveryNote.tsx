import {
  chatDraftKey,
  isSharedChatSend,
  sendChatMessageAgain,
  takeBackChatMessage,
} from "../lib/chatDelivery.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatSendUndo } from "./ChatSendUndo.tsx";

const NOTE_ACTION = "cursor-pointer font-semibold text-ink hover:underline";

function describeReason(delivery: NonNullable<ChatEntry["delivery"]>): string {
  if (delivery.state === "uncertain") return "This may not have arrived.";
  return delivery.reason ?? "";
}

/**
 * Says under a message that it was not delivered, with the ways out. One on its way has only Undo.
 * Others show nothing.
 */
export function ChatDeliveryNote(props: {
  readonly msg: ChatEntry;
  readonly isGroupStart: boolean;
}) {
  const { msg } = props;
  const { delivery } = msg;
  if (delivery === undefined) return null;
  if (delivery.state === "sending") return <ChatSendUndo {...props} />;
  const { outboxId } = delivery;
  const draftKey = chatDraftKey(msg.channelId, msg.parentId);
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
      <button
        type="button"
        className={NOTE_ACTION}
        onClick={() => void sendChatMessageAgain(outboxId)}
      >
        Send again
      </button>
      {!cannotCancel && (
        <button type="button" className={NOTE_ACTION} onClick={takeBack}>
          {isShared ? "Dismiss" : "Edit"}
        </button>
      )}
    </div>
  );
}
