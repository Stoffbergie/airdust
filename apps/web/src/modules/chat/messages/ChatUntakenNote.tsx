import { describeFailure, UNFORESEEN } from "../../../window/notices.ts";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { editHeldText, sendHeldText } from "../../writing/editor/sendReply.ts";
import { chatDraftKey } from "./chatDelivery.ts";

const NOTE_ACTION = "cursor-pointer font-semibold text-ink hover:underline";

/**
 * Says under a message that Airdust could not take it, so nothing of it is in the outbox. Those
 * sent after it wait, and can go out without it.
 */
export function ChatUntakenNote({ msg }: { readonly msg: ChatEntry }) {
  const { reason, sendId = "" } = msg.delivery ?? {};
  const draftKey = chatDraftKey(msg.channelId, msg.parentId);
  const isRefused = reason !== undefined;
  const { report } = describeFailure(undefined, "Could not send the message");
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] leading-5 text-ink-muted">
      {isRefused ? (
        <span>
          <span className="font-medium text-danger">Not sent. </span>
          {reason}
        </span>
      ) : (
        <span>Not sent yet</span>
      )}
      <button type="button" className={NOTE_ACTION} onClick={() => sendHeldText(draftKey, sendId)}>
        {isRefused ? "Try again" : "Send now"}
      </button>
      <button type="button" className={NOTE_ACTION} onClick={() => editHeldText(draftKey, sendId)}>
        Edit
      </button>
      {reason === UNFORESEEN && (
        <button type="button" data-notice-action className={NOTE_ACTION} onClick={report}>
          Report
        </button>
      )}
    </div>
  );
}
