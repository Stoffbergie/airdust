import { Bell, CornerUpRight } from "lucide-react";
import { type ReactElement, useContext, useRef, useState } from "react";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { ChatSpotlightContext } from "../lib/chatSpotlight.ts";
import { startEdit } from "../lib/messageEdits.ts";
import { useIsPointedAt } from "../lib/pointedMessage.ts";
import { useTidyMessage } from "../lib/useTidyMessage.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageBody } from "./ChatMessageBody.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatMessageToolbar } from "./ChatMessageToolbar.tsx";
import { ChatPersonCard } from "./ChatPersonCard.tsx";
import { ChatReactionsBar } from "./ChatReactionsBar.tsx";
import { ChatRepliesRow } from "./ChatRepliesRow.tsx";
import { DeleteMessageQuestion } from "./DeleteMessageQuestion.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

/** Keeps a long name clear of the actions over the corner of its message. A narrow row has fewer. */
const BESIDE_TOOLBAR =
  "[--toolbar:13rem] @max-[480px]:[--toolbar:7rem] group-hover:pr-[var(--toolbar)] group-has-focus-visible:pr-[var(--toolbar)] group-has-[[data-message-bar]_[aria-expanded=true]]:pr-[var(--toolbar)]";

/** Shown on a message that comes into the inbox, while that is being chosen. */
function InboxMark({ msg }: { readonly msg: ChatEntry }) {
  const { reach } = useContext(ChatSpotlightContext);
  const isInChannel = msg.parentId === undefined || msg.isAlsoInChannel === true;
  const isPost = msg.app === undefined && isInChannel;
  const comesIn =
    reach === "everything" ||
    (reach === "posts" && isPost) ||
    ((reach === "posts" || reach === "mentions") && msg.highlighted);
  if (!comesIn || msg.isSelf) return null;
  return (
    <Bell
      size={13}
      strokeWidth={2}
      aria-hidden="true"
      className="shrink-0 self-center text-ink-muted transition duration-200 starting:scale-60 starting:opacity-0"
    />
  );
}

/** Opens the card of whoever wrote the message, or shows `plain` where there is none to open. */
function AuthorCard(props: {
  readonly msg: ChatEntry;
  readonly plain: ReactElement;
  readonly trigger: ReactElement;
}) {
  const { msg } = props;
  const { channelId } = useContext(ChatPersonContext);
  const personId = msg.authorId ?? msg.app?.id;
  if (personId === undefined || channelId.length === 0) return props.plain;
  return (
    <ChatPersonCard
      personId={personId}
      fallback={{
        name: msg.author,
        initials: msg.initials,
        tint: msg.tint,
        avatarUrl: msg.avatarUrl,
        role: msg.app?.label,
        email: msg.authorEmail,
        isSelf: msg.isSelf,
      }}
      trigger={props.trigger}
    />
  );
}

function AuthorName({ msg }: { readonly msg: ChatEntry }) {
  const name = msg.isSelf ? "You" : msg.author;
  return (
    <AuthorCard
      msg={msg}
      plain={<span className="truncate font-semibold text-ink">{name}</span>}
      trigger={
        <span tabIndex={-1} className="cursor-pointer truncate font-semibold text-ink">
          {name}
        </span>
      }
    />
  );
}

function AuthorFace({ msg }: { readonly msg: ChatEntry }) {
  const avatar = (
    <AvatarBadge initials={msg.initials} tint={msg.tint} avatarUrl={msg.avatarUrl} size="lg" />
  );
  return (
    <AuthorCard
      msg={msg}
      plain={avatar}
      trigger={
        <button
          type="button"
          aria-label={msg.isSelf ? "About you" : `About ${msg.author}`}
          className="block cursor-pointer rounded-full transition-opacity hover:opacity-85"
        >
          {avatar}
        </button>
      }
    />
  );
}

function RowHeading(props: {
  readonly msg: ChatEntry;
  readonly time: string;
  readonly isSending: boolean;
  readonly toolbarPadding: string;
}) {
  const { msg } = props;
  return (
    <div className={`flex items-baseline gap-2 text-[14.5px] leading-5 ${props.toolbarPadding}`}>
      <AuthorName msg={msg} />
      {msg.app !== undefined && (
        <span className="shrink-0 text-[12.5px] text-ink-muted">{msg.app.label}</span>
      )}
      <span className="shrink-0 text-[12.5px] text-ink-muted tabular-nums">
        {props.isSending ? <span className="airdust-after-a-second">Sending</span> : props.time}
      </span>
      <InboxMark msg={msg} />
    </div>
  );
}

/**
 * The face of whoever wrote it, or the time under the pointer when that is shown above. An arrow
 * takes its place while the pointer is on a quote of this message, and stays in view beside a long
 * one.
 */
function RowStart({
  msg,
  isGroupStart,
}: {
  readonly msg: ChatEntry;
  readonly isGroupStart: boolean;
}) {
  const isPointedAt = useIsPointedAt(msg.id);
  return (
    <div className="relative w-9 shrink-0">
      {isPointedAt && (
        <span className="pointer-events-none absolute inset-0 text-[var(--link)] transition duration-150 starting:-translate-x-1 starting:opacity-0">
          <span
            className={`sticky top-2 flex items-center justify-center ${isGroupStart ? "h-9" : "h-[22px]"}`}
          >
            <CornerUpRight size={isGroupStart ? 24 : 20} strokeWidth={2.4} aria-hidden="true" />
          </span>
        </span>
      )}
      {isGroupStart ? (
        <div
          className={`transition-[opacity,visibility] duration-150 ${isPointedAt ? "invisible opacity-0" : ""}`}
        >
          <AuthorFace msg={msg} />
        </div>
      ) : (
        <span className="relative block text-center text-[11px] leading-[22px] text-ink-muted tabular-nums">
          <span className="absolute inset-0 inline-flex items-center justify-center group-focus-within:opacity-0 group-hover:opacity-0">
            {!isPointedAt && <InboxMark msg={msg} />}
          </span>
          <span
            className={`opacity-0 ${isPointedAt ? "" : "group-focus-within:opacity-100 group-hover:opacity-100"}`}
          >
            {msg.time}
          </span>
        </span>
      )}
    </div>
  );
}

/** Space above and below a row belongs to it, so the shade under the pointer never breaks. */
function describeRowSpace(props: { readonly isGroupStart: boolean; readonly isGroupEnd: boolean }) {
  return `${props.isGroupStart ? "pt-2" : "pt-px"} ${props.isGroupEnd ? "pb-2" : "pb-px"}`;
}

/**
 * What can be done with a message. One not delivered yet has only its thread, a deleted one only
 * its replies.
 */
function listRowActions(msg: ChatEntry, actions: ChatMessageActions) {
  const { onOpenThread, onToggleReaction, onReply, allowSend, boxKey } = actions;
  const isThere = msg.delivery === undefined && msg.isDeleted !== true;
  const canReact = onToggleReaction !== undefined && isThere;
  const openThread = onOpenThread && (() => onOpenThread(msg.parentId ?? msg.id));
  return {
    openThread,
    replyInThread: msg.isDeleted === true ? undefined : openThread,
    reply: onReply !== undefined && isThere ? () => onReply(msg) : undefined,
    react: canReact ? (emoji: string) => onToggleReaction(msg.id, emoji) : undefined,
    changeableIn: canReact && allowSend && msg.isSelf ? boxKey : undefined,
  };
}

/** One message, the same in a conversation, a thread and the inbox. */
export function ChatMessageRow(props: {
  readonly msg: ChatEntry;
  /** With its day, where nothing above it says that. */
  readonly time: string;
  /** False when it follows another message of the same person closely. */
  readonly isGroupStart: boolean;
  readonly isGroupEnd: boolean;
  /** Non-undefined when this message was jumped to; increments on repeat jumps to re-flash. */
  readonly litKey?: number | undefined;
  readonly actions: ChatMessageActions;
}) {
  const { msg, isGroupStart, actions } = props;
  const { openThread, replyInThread, reply, react, changeableIn } = listRowActions(msg, actions);
  const [isAskingToDelete, setIsAskingToDelete] = useState(false);
  const { shown, wording } = useTidyMessage(msg);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const isSending = msg.delivery?.state === "sending";
  const isDelivered = msg.delivery === undefined;
  return (
    <div
      className={`group relative -mx-3 flex gap-3 rounded-[12px] px-3 hover:bg-ink/[0.035] ${describeRowSpace(props)}`}
    >
      {props.litKey !== undefined && (
        <span
          key={props.litKey}
          aria-hidden="true"
          className="airdust-lit pointer-events-none absolute inset-0 rounded-[12px]"
        />
      )}
      <RowStart msg={msg} isGroupStart={isGroupStart} />
      <div className="min-w-0 flex-1">
        {isSending && !isGroupStart && <span className="sr-only">Sending</span>}
        {isGroupStart && (
          <RowHeading
            msg={msg}
            time={props.time}
            isSending={isSending}
            toolbarPadding={isDelivered ? BESIDE_TOOLBAR : ""}
          />
        )}
        <ChatMessageBody msg={shown} isAsSent={wording?.isAsSent} actions={actions} />
        <ChatDeliveryNote msg={msg} />
        {changeableIn !== undefined && isAskingToDelete && (
          <DeleteMessageQuestion
            itemId={msg.id}
            openedFromRef={menuButtonRef}
            onClose={() => setIsAskingToDelete(false)}
          />
        )}
        <ChatReactionsBar reactions={msg.reactions} onToggleReaction={react} />
        {openThread !== undefined && <ChatRepliesRow msg={msg} onOpen={openThread} />}
      </div>
      {isDelivered && (
        <ChatMessageToolbar
          messageId={msg.id}
          onOpenThread={replyInThread}
          onReply={reply}
          isAboveRow={!isGroupStart}
          onReact={react}
          reactions={msg.reactions}
          wording={wording}
          ownMenu={
            changeableIn === undefined
              ? undefined
              : {
                  buttonRef: menuButtonRef,
                  onEdit: () => void startEdit(changeableIn, msg.id),
                  onDelete: () => setIsAskingToDelete(true),
                }
          }
        />
      )}
    </div>
  );
}
