import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { MessageButtons } from "./MessageButtons.tsx";
import { MessageEditor } from "./MessageEditor.tsx";
import { useMessageEdit } from "./messageEdits.ts";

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
  return (
    <div className="relative text-[15px] leading-[22px] tracking-[-0.003em] [text-wrap:pretty] text-ink">
      <ChatMessageContent
        msg={msg}
        isAsSent={isAsSent}
        onOpenChannel={onOpenChannel}
        onOpenQuoted={onOpenQuoted}
      />
      {msg.buttons !== undefined && (
        <MessageButtons buttons={msg.buttons} onWriteText={actions.onWriteText} />
      )}
    </div>
  );
}
