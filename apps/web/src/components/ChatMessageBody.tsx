import { useMessageEdit } from "../lib/messageEdits.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatSendUndo } from "./ChatSendUndo.tsx";
import { MessageButtons } from "./MessageButtons.tsx";
import { MessageEditor } from "./MessageEditor.tsx";

/** What the message says, or the box it is edited in. */
export function ChatMessageBody({
  msg,
  isAsSent,
  actions,
}: {
  readonly msg: ChatEntry;
  readonly isAsSent?: boolean | undefined;
  readonly actions: ChatMessageActions;
}) {
  const { boxKey, onOpenChannel, onOpenQuoted } = actions;
  const edit = useMessageEdit(boxKey, msg.id);
  if (edit !== undefined && msg.isDeleted !== true) {
    return <MessageEditor msg={msg} edit={edit} onOpenChannel={onOpenChannel} />;
  }
  const isSending = msg.delivery?.state === "sending";
  const tone = isSending ? "text-ink-muted" : "text-ink";
  const roomForUndo = isSending ? "pr-16" : "";
  return (
    <div
      className={`relative text-[15px] leading-[22px] tracking-[-0.003em] [text-wrap:pretty] ${tone} ${roomForUndo}`}
    >
      <ChatMessageContent
        msg={msg}
        isAsSent={isAsSent}
        onOpenChannel={onOpenChannel}
        onOpenQuoted={onOpenQuoted}
      />
      {msg.buttons !== undefined && (
        <MessageButtons buttons={msg.buttons} onWriteText={actions.onWriteText} />
      )}
      <ChatSendUndo msg={msg} />
    </div>
  );
}
