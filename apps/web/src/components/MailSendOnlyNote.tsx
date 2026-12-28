import { CHAT_COLUMN } from "../lib/chatColumn.ts";
import { ActionButton } from "./ui/action-button.tsx";

/** Takes the place of the reply box under a mail that a machine sent. */
export function MailSendOnlyNote(props: { readonly onReply: () => void }) {
  return (
    <div
      className={`airdust-message-box flex items-center gap-1.5 pt-2 pb-5 text-[13px] text-ink-muted ${CHAT_COLUMN}`}
    >
      <span>Replies to this address may not be read.</span>
      <ActionButton tone="ghost" size="sm" onClick={props.onReply}>
        Reply anyway
      </ActionButton>
    </div>
  );
}
