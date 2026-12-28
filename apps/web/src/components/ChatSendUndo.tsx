import { chatDraftKey, isSharedChatSend, takeBackChatMessage } from "../lib/chatDelivery.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";

/** Undo beside the last line of a message, for as long as it can be taken back. */
export function ChatSendUndo({ msg }: { readonly msg: ChatEntry }) {
  const { delivery, channelId, parentId } = msg;
  if (delivery?.canTakeBack !== true) return null;
  const { outboxId } = delivery;
  const isShared = delivery.isShared === true || isSharedChatSend(outboxId);
  return (
    <button
      type="button"
      data-undo-send=""
      className="airdust-raised absolute right-0 -bottom-px z-10 h-6 cursor-pointer rounded-[8px] px-2.5 text-[12.5px] font-semibold shadow-[var(--shadow-small)] hover:bg-[var(--surface-hover)]"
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
