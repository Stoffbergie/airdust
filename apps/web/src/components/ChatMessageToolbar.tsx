import { MessageCircle, Reply, SmilePlus } from "lucide-react";
import { useContext, useState } from "react";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { MessageBarsContext } from "../lib/messageBars.ts";
import { useMostUsedEmoji } from "../lib/mostUsedEmoji.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { AgentCopyButton } from "./AgentCopyButton.tsx";
import {
  ChatMessageMenu,
  type MessageWording,
  type OwnMessageActions,
} from "./ChatMessageMenu.tsx";
import { EmojiPicker } from "./EmojiPicker.tsx";
import { ReactionEmoji } from "./ReactionEmoji.tsx";

const ACTION_BUTTON =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-ink/7 hover:text-ink aria-pressed:bg-ink/9 aria-expanded:bg-ink/9 aria-expanded:text-ink";
const SHOWN_ON_HOVER =
  "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-has-focus-visible:pointer-events-auto group-has-focus-visible:opacity-100 has-aria-expanded:pointer-events-auto has-aria-expanded:opacity-100";

function QuickReactions(props: {
  readonly reactions: ChatEntry["reactions"];
  readonly onReact: (emoji: string) => void;
}) {
  const own = new Set(
    props.reactions.filter(({ meReacted }) => meReacted).map(({ emoji }) => emoji),
  );
  return useMostUsedEmoji().map((emoji) => (
    <button
      key={emoji}
      type="button"
      aria-label={`React with ${emoji}`}
      aria-pressed={own.has(emoji)}
      onClick={() => props.onReact(emoji)}
      className={`${ACTION_BUTTON} @max-[480px]:hidden`}
    >
      <ReactionEmoji emoji={emoji} />
    </button>
  ));
}

/** What can be done with a message, over its top right corner while the pointer or focus is on it. */
export function ChatMessageToolbar(props: {
  readonly messageId: string;
  readonly onOpenThread: (() => void) | undefined;
  readonly onReply: (() => void) | undefined;
  readonly onReact: ((emoji: string) => void) | undefined;
  readonly reactions: ChatEntry["reactions"];
  /** Absent on a message of somebody else. */
  readonly ownMenu: OwnMessageActions | undefined;
  /** Absent on a message with nothing to tidy. */
  readonly wording: MessageWording | undefined;
  /** Without a name on its first line, a row has words where the buttons would be. */
  readonly isAboveRow: boolean;
}) {
  const { onOpenThread, onReply, onReact, ownMenu, wording } = props;
  const { accountId } = useContext(ChatPersonContext);
  const [isPicking, setIsPicking] = useState(false);
  const isDrawn = useContext(MessageBarsContext);
  if (!isDrawn) return null;
  return (
    <div
      data-message-bar=""
      className={`airdust-raised absolute right-3 z-10 inline-flex rounded-[11px] p-0.5 shadow-[var(--shadow-small)] group-has-data-editing:hidden ${SHOWN_ON_HOVER} ${props.isAboveRow ? "-top-[27px]" : "-top-2"}`}
    >
      {onReact !== undefined && (
        <>
          <QuickReactions reactions={props.reactions} onReact={onReact} />
          <EmojiPicker
            trigger={
              <button
                type="button"
                aria-label="Add a reaction"
                title="Add a reaction"
                className={ACTION_BUTTON}
              >
                <SmilePlus size={17} strokeWidth={1.6} />
              </button>
            }
            isOpen={isPicking}
            onOpenChange={setIsPicking}
            accountId={accountId}
            isForReaction
            onPick={({ text }) => onReact(text)}
          />
        </>
      )}
      {onOpenThread !== undefined && (
        <button
          type="button"
          aria-label="Reply in thread"
          title="Reply in thread"
          onClick={onOpenThread}
          className={ACTION_BUTTON}
        >
          <MessageCircle size={17} strokeWidth={1.6} />
        </button>
      )}
      {onReply !== undefined && (
        <button
          type="button"
          aria-label="Reply"
          title="Reply"
          onClick={onReply}
          className={ACTION_BUTTON}
        >
          <Reply size={17} strokeWidth={1.6} />
        </button>
      )}
      <AgentCopyButton id={props.messageId} className={ACTION_BUTTON} />
      <ChatMessageMenu
        messageId={props.messageId}
        own={ownMenu}
        wording={wording}
        buttonClass={ACTION_BUTTON}
      />
    </div>
  );
}
