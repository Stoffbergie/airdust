import { describeFailure, UNFORESEEN } from "../../../window/notices.ts";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import {
  chatDraftKey,
  isSharedChatSend,
  sendChatMessageAgain,
  takeBackChatMessage,
} from "./chatDelivery.ts";
import { ChatUntakenNote } from "./ChatUntakenNote.tsx";

const NOTE = "mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] leading-5 text-ink-muted";
const NOTE_ACTION = "cursor-pointer font-semibold text-ink hover:underline";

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
  if (delivery === undefined || delivery.state === "sending") return null;
  const { outboxId } = delivery;
  if (outboxId === "") return <ChatUntakenNote msg={msg} />;
  const canTakeBack = delivery.hasUploadedFiles !== true;
  const isShared = delivery.isShared === true || isSharedChatSend(outboxId);
  const draftKey = chatDraftKey(msg.channelId, msg.parentId);
  const takeBack = () => void takeBackChatMessage(outboxId, isShared ? undefined : draftKey);
  if (delivery.state === "waiting") {
    return (
      <div className={NOTE}>
        <span>Waiting to send</span>
        {canTakeBack && (
          <button type="button" className={NOTE_ACTION} onClick={takeBack}>
            {isShared ? "Cancel" : "Edit"}
          </button>
        )}
      </div>
    );
  }
  const failureTone = delivery.state === "failed" ? "text-danger" : "text-ink-secondary";
  return (
    <div className={NOTE}>
      <span>
        <span className={`font-medium ${failureTone}`}>Not sent. </span>
        {delivery.reason}
      </span>
      {delivery.withoutQuote !== "only" && (
        <button
          type="button"
          className={NOTE_ACTION}
          onClick={() => void sendChatMessageAgain(outboxId)}
        >
          Try again
        </button>
      )}
      {delivery.withoutQuote !== undefined && (
        <button
          type="button"
          className={NOTE_ACTION}
          onClick={() => void sendChatMessageAgain(outboxId, { withoutQuote: true })}
        >
          Send without quote
        </button>
      )}
      {canTakeBack && (
        <button type="button" className={NOTE_ACTION} onClick={takeBack}>
          {isShared ? "Dismiss" : "Edit"}
        </button>
      )}
      <ReportRefusal code={delivery.refusalCode} />
    </div>
  );
}
