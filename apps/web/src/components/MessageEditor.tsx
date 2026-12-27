import { Check, X } from "lucide-react";
import { type KeyboardEvent, useContext, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { hasWords } from "../lib/draftText.ts";
import {
  changeEdit,
  endEdit,
  endSavedEdit,
  hasChanges,
  type MessageEdit,
  noteShownEdit,
} from "../lib/messageEdits.ts";
import { useIsShownRef } from "../lib/useIsShownRef.ts";
import { toastRpcError } from "../lib/workspaceActionHelpers.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { moveCursorToEnd } from "../lib/writtenEditing.ts";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { ComposerTool } from "./ComposerTool.tsx";
import { MessageComposer } from "./MessageComposer.tsx";

const NOT_CHANGED = "The message was not changed.";

/** Saves an edit, and closes it once the conversation shows the new text. */
function useSaveEdit(boxKey: string, msg: ChatEntry, edit: MessageEdit) {
  const isShownRef = useIsShownRef();
  const [savedMsg, setSavedMsg] = useState<ChatEntry>();
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const isShown = savedMsg !== undefined && savedMsg !== msg;
  useEffect(() => {
    if (isShown) endEdit(boxKey);
  }, [isShown, boxKey]);
  const save = async () => {
    if (isSaving || !hasWords(edit.written)) return;
    if (!hasChanges(edit)) {
      endEdit(boxKey);
      return;
    }
    setIsSaving(true);
    setProblem(undefined);
    try {
      await callDaemonRpc("chat.editMessage", {
        itemId: msg.id,
        original: edit.original,
        written: edit.written,
      });
      if (isShownRef.current) setSavedMsg(msg);
      else endSavedEdit(boxKey, edit.written);
    } catch (err) {
      setIsSaving(false);
      if (isShownRef.current) setProblem(err instanceof Error ? err.message : NOT_CHANGED);
      else toastRpcError(err, NOT_CHANGED);
    }
  };
  return { save, isSaving, problem };
}

/** Puts the keyboard in the box when it opens, and when another message is asked for instead. */
function useEditorFocus(boxKey: string) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    box.focus();
    moveCursorToEnd(box);
    return noteShownEdit(boxKey, () => box.focus());
  }, [boxKey]);
  return boxRef;
}

/** A message of the person with its text in a box, between what stays as it is. */
export function MessageEditor(props: {
  readonly msg: ChatEntry;
  readonly boxKey: string;
  readonly edit: MessageEdit;
  readonly onOpenChannel: (channelId: string) => void;
}) {
  const { msg, boxKey, edit } = props;
  const { accountId, channelId } = useContext(ChatPersonContext);
  const boxRef = useEditorFocus(boxKey);
  const { save, isSaving, problem } = useSaveEdit(boxKey, msg, edit);
  const above = { ...msg, blocks: edit.answered, links: [], attachments: [], edited: false };
  const below = { ...msg, blocks: [], edited: false };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const isInside = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (event.key !== "Escape" || !isInside || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (!isSaving) endEdit(boxKey);
  };
  return (
    <div data-editing="" className="flex flex-col gap-2.5 py-1" onKeyDown={handleKeyDown}>
      {edit.answered.length > 0 && (
        <ChatMessageContent msg={above} onOpenChannel={props.onOpenChannel} />
      )}
      <MessageComposer
        boxRef={boxRef}
        messageKey={msg.id}
        label="Edit message"
        placeholder="Write a message"
        written={edit.written}
        onChange={(written) => changeEdit(boxKey, written)}
        accountId={accountId}
        mentionable={{ channelId }}
        sendKey="enter"
        allowSend
        canSend={!isSaving}
        isDisabled={isSaving}
        onSend={() => void save()}
        actions={
          <div className="ml-auto flex items-center gap-0.5">
            <span
              aria-hidden="true"
              className="mx-1.5 h-[18px] w-px shrink-0 bg-hairline-strong @max-[420px]:hidden"
            />
            <ComposerTool
              label="Cancel"
              icon={X}
              isActive={false}
              disabled={isSaving}
              onClick={() => endEdit(boxKey)}
            />
            <ComposerTool
              label="Save"
              icon={Check}
              isActive={false}
              disabled={isSaving || !hasWords(edit.written)}
              onClick={() => void save()}
            />
          </div>
        }
      />
      {problem !== undefined && (
        <p role="alert" className="text-[12.5px] leading-5 text-danger">
          {problem}
        </p>
      )}
      {(msg.links.length > 0 || msg.attachments.length > 0) && (
        <ChatMessageContent msg={below} onOpenChannel={props.onOpenChannel} />
      )}
    </div>
  );
}
