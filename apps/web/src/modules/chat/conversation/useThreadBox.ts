import { type RefObject, useEffect, useRef } from "react";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { useHasStartedReply } from "../../writing/drafts/savedDrafts.ts";
import { focusUnlessTyping } from "../../writing/editor/textBoxFocus.ts";
import { chatDraftKey } from "../messages/chatDelivery.ts";
import { answerMessage } from "./answeredMessage.ts";

interface ThreadBoxOptions {
  readonly channelId: string;
  readonly parentId: string;
  /** The first message and its replies, as far as they are here. */
  readonly messages: ReadonlyArray<ChatEntry>;
  /** Whether a reply quotes one of the messages, as in a Teams chat, which has no threads. */
  readonly isThreadedByQuotes: boolean;
  /** Takes the focus each time this changes, unless it is 0. */
  readonly focusCount: number;
}

interface ThreadBox {
  readonly boxKey: string;
  readonly inputRef: RefObject<HTMLDivElement | null>;
  /** Says whom a reply answers when no message is picked: whoever else wrote last. */
  readonly placeholder: string | undefined;
  readonly canReply: boolean;
  /** Makes the reply an answer to one of the messages, where that can be picked. */
  readonly onReply: ((msg: ChatEntry) => void) | undefined;
}

function describeAnswered(messages: ReadonlyArray<ChatEntry>): string | undefined {
  const newest = messages.findLast((msg) => !msg.isSelf && msg.isDeleted !== true);
  return newest && `Reply to ${newest.author}`;
}

/** What the box below a thread needs to know. It leaves the cursor in a box that is written in. */
export function useThreadBox(options: ThreadBoxOptions): ThreadBox {
  const { channelId, parentId, messages, isThreadedByQuotes, focusCount } = options;
  const inputRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusCount > 0) focusUnlessTyping(inputRef.current);
  }, [focusCount]);
  const boxKey = chatDraftKey(channelId, parentId);
  const hasText = useHasStartedReply(boxKey);
  if (!isThreadedByQuotes) {
    return { boxKey, inputRef, placeholder: undefined, canReply: true, onReply: undefined };
  }
  const first = messages.find(({ id }) => id === parentId);
  const placeholder = describeAnswered(messages);
  const isThere = first !== undefined && (first.isDeleted !== true || placeholder !== undefined);
  const canReply = isThere || hasText;
  const pickMessage = (msg: ChatEntry) => {
    answerMessage(boxKey, msg);
    inputRef.current?.focus();
  };
  return {
    boxKey,
    inputRef,
    placeholder,
    canReply,
    onReply: canReply ? pickMessage : undefined,
  };
}
