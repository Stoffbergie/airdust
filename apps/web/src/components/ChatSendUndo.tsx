import { chatDraftKey, isSharedChatSend, takeBackChatMessage } from "../lib/chatDelivery.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";

/** Undo at the end of the first line of a message, for as long as it can be taken back. */
export function ChatSendUndo(props: { readonly msg: ChatEntry; readonly isGroupStart: boolean }) {
  const { delivery, channelId, parentId } = props.msg;
  if (delivery?.canTakeBack !== true) return null;
  const { outboxId } = delivery;
  const isShared = delivery.isShared === true || isSharedChatSend(outboxId);
  return (
    <button
      type="button"
      className={`airdust-raised absolute right-3 z-10 h-6 cursor-pointer rounded-[8px] px-2.5 text-[12.5px] font-semibold shadow-[var(--shadow-small)] hover:bg-[var(--surface-hover)] ${props.isGroupStart ? "top-2" : "top-0"}`}
      onClick={() =>
        void takeBackChatMessage(
          outboxId,
          isShared ? undefined : chatDraftKey(channelId, parentId),
          {
            onlyPendingUndo: delivery.isUncertainRetry === true,
            useRememberedBox: true,
          },
        )
      }
    >
      Undo
    </button>
  );
}
