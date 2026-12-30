import { type RefObject, useEffect, useRef, useState } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { useChatDraft, useDiscardedDraft } from "../lib/chatDrafts.ts";
import { toDraftText } from "../lib/draftText.ts";
import { endEdit, startLastEdit, useEditCount, useStrandedEdit } from "../lib/messageEdits.ts";
import { isStarted, useSavedReply } from "../lib/savedDrafts.ts";
import { focusUnlessTyping } from "../lib/textBoxFocus.ts";
import { useSuggestedReply } from "../lib/useSuggestedReply.ts";
import { isWhatsApp } from "../lib/whatsappSending.ts";
import { sendTextTo, type StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { AnsweredLine } from "./AnsweredLine.tsx";
import { ChatAgentDraft } from "./ChatAgentDraft.tsx";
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

/** Keeps the words of an edit within reach when its message is not there to go on with. */
function StrandedEdit(props: {
  readonly boxKey: string;
  readonly messages: ReadonlyArray<ChatEntry>;
}) {
  const edit = useStrandedEdit(props.boxKey, props.messages);
  if (edit === undefined) return null;
  return (
    <div className="airdust-late flex items-start gap-3 px-4 pt-2.5 text-[13px] leading-5">
      <p className="max-h-40 min-w-0 flex-1 overflow-y-auto break-words whitespace-pre-wrap text-ink">
        <span className="block text-ink-muted">Your edit was not saved</span>
        {toDraftText(edit.written).text}
      </p>
      <button
        type="button"
        onClick={() => endEdit(edit)}
        className="shrink-0 cursor-pointer font-semibold text-ink-secondary hover:text-ink"
      >
        Discard
      </button>
    </div>
  );
}

interface ChatMessageBoxProps {
  readonly channelId: string;
  /** The first message of the thread it is for. */
  readonly parentId?: string | undefined;
  /** The messages above it. Arrow up in the empty box edits the last own one. */
  readonly messages: ReadonlyArray<ChatEntry>;
  /** While true, an edited message may be missing only because it is not here yet. */
  readonly isLoading?: boolean;
  /** Whether nothing was written in the chat yet. */
  readonly isFirst?: boolean | undefined;
  readonly accountId: string | undefined;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly allowSend: boolean;
  readonly onEnableSend: () => void;
  readonly onSend: (input: StageChatMessageInput) => Promise<boolean>;
}

function OwnMessageBox(props: ChatMessageBoxProps) {
  const { channelId, parentId, boxRef } = props;
  const boxKey = chatDraftKey(channelId, parentId);
  const suggestion = useSuggestedReply({ boxKey, channelId, parentId, messages: props.messages });
  const isInWhatsApp = isWhatsApp(props.accountId);
  const canEdit = props.allowSend && !isInWhatsApp;
  return (
    <LockedComposerBar
      isChat
      channelId={channelId}
      draftKey={boxKey}
      inputRef={boxRef}
      accountId={props.accountId}
      label={props.label}
      placeholder={props.placeholder}
      isAnswer={isInWhatsApp && parentId !== undefined}
      isFirst={props.isFirst}
      allowSend={props.allowSend}
      onEnableSend={props.onEnableSend}
      notice={
        <>
          {!props.isLoading && <StrandedEdit boxKey={boxKey} messages={props.messages} />}
          <AnsweredLine boxKey={boxKey} boxRef={boxRef} />
        </>
      }
      onEditLast={canEdit ? () => startLastEdit(boxKey, props.messages) : undefined}
      suggestion={suggestion}
      onSend={sendTextTo({ channelId, parentId }, props.onSend)}
    />
  );
}

/**
 * Whether the person writes something of their own although a draft waits. Once their box was in
 * use it stays, so that nothing they press or type in it goes missing.
 */
function useOwnWriting({ channelId, parentId, messages, isLoading, boxRef }: ChatMessageBoxProps) {
  const boxKey = chatDraftKey(channelId, parentId);
  const reply = useSavedReply(boxKey);
  const strandedEdit = useStrandedEdit(boxKey, messages);
  const [wasUsed, setWasUsed] = useState(false);
  const hasText = isStarted(reply) || reply.answered !== undefined;
  const isWriting = wasUsed || hasText || (isLoading !== true && strandedEdit !== undefined);
  const hadTextRef = useRef(hasText);
  useEffect(() => {
    if (hasText && !hadTextRef.current && document.hasFocus()) boxRef.current?.focus();
    hadTextRef.current = hasText;
  }, [hasText, boxRef]);
  return { isWriting, noteUse: () => setWasUsed(true) };
}

/**
 * Where a message for a conversation or a thread is written. What an agent drafted for it stands
 * there instead, and above it while the person writes something of their own.
 */
export function ChatMessageBox(props: ChatMessageBoxProps) {
  useFocusAfterEdit(chatDraftKey(props.channelId, props.parentId), props.boxRef);
  const waiting = useChatDraft(props.channelId, props.parentId);
  const { discardedId, discard, restore } = useDiscardedDraft();
  const { isWriting, noteUse } = useOwnWriting(props);
  const showsOwnBox = waiting === undefined || isWriting;
  return (
    <>
      {waiting !== undefined && (
        <ChatAgentDraft
          key={waiting.draft.inboxId}
          waiting={waiting}
          boxRef={showsOwnBox ? undefined : props.boxRef}
          allowSend={props.allowSend}
          onEnableSend={props.onEnableSend}
          onDiscard={(inboxId) => void discard(inboxId)}
        />
      )}
      {discardedId !== undefined && (
        <p role="status" className="px-6 pt-1 text-[13px] leading-5 text-ink-muted">
          Draft discarded
          <button
            type="button"
            data-notice-action
            onClick={() => void restore(discardedId)}
            className="ml-3 cursor-pointer font-semibold text-ink hover:underline"
          >
            Undo
          </button>
        </p>
      )}
      {showsOwnBox && (
        <div onFocus={noteUse}>
          <OwnMessageBox {...props} />
        </div>
      )}
    </>
  );
}
