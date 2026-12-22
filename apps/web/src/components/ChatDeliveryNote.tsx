import { chatDraftKey, sendChatMessageAgain, takeBackChatMessage } from "../lib/chatDelivery.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";

const NOTE_ACTION = "cursor-pointer font-medium text-ink-secondary hover:text-ink";

function describeDelivery(delivery: NonNullable<ChatEntry["delivery"]>): string {
  switch (delivery.state) {
    case "sending":
      return "Sending";
    case "held":
      return "Not sent";
    case "failed":
      return `Not sent. ${delivery.reason ?? ""}`;
    case "uncertain":
      return "This may not have arrived.";
  }
}

/** Says under a message that it was not delivered, with the ways out. Delivered ones show nothing. */
export function ChatDeliveryNote({ msg }: { readonly msg: ChatEntry }) {
  const { delivery } = msg;
  if (delivery === undefined) return null;
  const { outboxId } = delivery;
  const draftKey = chatDraftKey(msg.channelId, msg.parentId);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-ink-muted">
      <span>{describeDelivery(delivery)}</span>
      {delivery.state !== "sending" && (
        <button
          type="button"
          className={NOTE_ACTION}
          onClick={() => void sendChatMessageAgain(outboxId, draftKey)}
        >
          Send again
        </button>
      )}
      {delivery.state !== "sending" && (
        <button
          type="button"
          className={NOTE_ACTION}
          onClick={() => void takeBackChatMessage(outboxId, draftKey)}
        >
          Edit
        </button>
      )}
    </div>
  );
}
