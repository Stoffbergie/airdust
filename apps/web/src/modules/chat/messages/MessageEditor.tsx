import { type KeyboardEvent, useContext, useEffect, useRef } from "react";

import { FailureText } from "../../../window/FailureText.tsx";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { hasWords } from "../../writing/drafts/draftText.ts";
import { ComposerTool } from "../../writing/editor/ComposerTool.tsx";
import { MessageComposer } from "../../writing/editor/MessageComposer.tsx";
import { focusUnlessTyping } from "../../writing/editor/textBoxFocus.ts";
import { moveCursorToEnd } from "../../writing/editor/writtenEditing.ts";
import { ChatPersonContext } from "../people/chatPersonContext.ts";
import { chatDraftKey } from "./chatDelivery.ts";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { changeEdit, endEdit, type MessageEdit, noteShownEdit, saveEdit } from "./messageEdits.ts";

/** Puts the keyboard in the box when it opens, and when another message is asked for instead. */
function useEditorFocus({ boxKey, itemId }: MessageEdit) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    focusUnlessTyping(box);
    if (document.activeElement === box) moveCursorToEnd(box);
    return noteShownEdit({ boxKey, itemId }, box);
  }, [boxKey, itemId]);
  return boxRef;
}

/** A message of the person with its text in a box, between what stays as it is. */
export function MessageEditor(props: {
  readonly msg: ChatEntry;
  readonly edit: MessageEdit;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { msg, edit } = props;
  const { isSaving, problem } = edit;
  const { accountId, channelId } = useContext(ChatPersonContext);
  const boxRef = useEditorFocus(edit);
  const shownCount = edit.answeredCount - (msg.hasHiddenAnswer === true ? 1 : 0);
  const answered = msg.blocks.slice(0, Math.max(0, shownCount));
  const above = { ...msg, blocks: answered, links: [], attachments: [], edited: false };
  const below = { ...msg, blocks: [], edited: false };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const isInside = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (event.key !== "Escape" || !isInside || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (!isSaving) endEdit(edit);
  };
  return (
    <div data-editing="" className="flex flex-col gap-2.5 py-1" onKeyDown={handleKeyDown}>
      {answered.length > 0 && (
        <ChatMessageContent msg={above} onOpenChannel={props.onOpenChannel} />
      )}
      <MessageComposer
        boxRef={boxRef}
        messageKey={msg.id}
        label="Edit message"
        placeholder="Write a message"
        written={edit.written}
        onChange={(written) => changeEdit(edit, written)}
        accountId={accountId}
        mentionable={{ channelId, isInThread: edit.boxKey !== chatDraftKey(channelId) }}
        sendKey="enter"
        allowSend
        canSend={!isSaving}
        isDisabled={isSaving}
        onSend={() => void saveEdit(edit)}
        actions={
          <div className="ml-auto flex items-center gap-0.5">
            <span
              aria-hidden="true"
              className="mx-1.5 h-[18px] w-px shrink-0 bg-hairline-strong @max-[420px]:hidden"
            />
            <ComposerTool
              label="Cancel"
              icon="x"
              isActive={false}
              disabled={isSaving}
              onClick={() => endEdit(edit)}
            />
            <ComposerTool
              label="Save"
              icon="check"
              isActive={false}
              disabled={isSaving || !hasWords(edit.written)}
              onClick={() => void saveEdit(edit)}
            />
          </div>
        }
      />
      {problem !== undefined && (
        <p role="alert" className="text-[12.5px] leading-5 text-danger">
          <FailureText notice={problem} />
        </p>
      )}
      {(msg.links.length > 0 || msg.attachments.length > 0) && (
        <ChatMessageContent msg={below} onOpenChannel={props.onOpenChannel} />
      )}
    </div>
  );
}
