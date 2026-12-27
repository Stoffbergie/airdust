import { type RefObject, useEffect, useRef } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { toSentText } from "../lib/draftText.ts";
import { startLastEdit, useEditCount } from "../lib/messageEdits.ts";
import { focusUnlessTyping } from "../lib/textBoxFocus.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";

/** Goes back to the message box when an edit above it is over. */
function useFocusAfterEdit(boxKey: string, boxRef: RefObject<HTMLDivElement | null>): void {
  const editCount = useEditCount(boxKey);
  const earlierCountRef = useRef(editCount);
  useEffect(() => {
    if (editCount < earlierCountRef.current) focusUnlessTyping(boxRef.current);
    earlierCountRef.current = editCount;
  }, [editCount, boxRef]);
}

/** Where a message for a conversation or a thread is written. */
export function ChatMessageBox(props: {
  readonly channelId: string;
  /** The first message of the thread it is for. */
  readonly parentId?: string | undefined;
  /** The messages above it. Arrow up in the empty box edits the last own one. */
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly accountId: string | undefined;
  readonly label: string;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly allowSend: boolean;
  readonly onEnableSend: () => void;
  readonly onSend: (input: StageChatMessageInput) => Promise<boolean>;
}) {
  const { channelId, parentId, boxRef } = props;
  const boxKey = chatDraftKey(channelId, parentId);
  useFocusAfterEdit(boxKey, boxRef);
  return (
    <LockedComposerBar
      isChat
      channelId={channelId}
      draftKey={boxKey}
      inputRef={boxRef}
      accountId={props.accountId}
      label={props.label}
      allowSend={props.allowSend}
      onEnableSend={props.onEnableSend}
      onEditLast={props.allowSend ? () => startLastEdit(boxKey, props.messages) : undefined}
      onSend={(text, options) =>
        props.onSend({
          sendId: options?.sendId,
          channelId,
          parentId,
          attachments: options?.attachments,
          keepSeparate: options?.keepSeparate,
          ...toSentText(text, "plain"),
        })
      }
    />
  );
}
