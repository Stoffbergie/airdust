import { Bell } from "lucide-react";
import { type ReactElement, useContext } from "react";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { ChatSpotlightContext } from "../lib/chatSpotlight.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatMessageToolbar } from "./ChatMessageToolbar.tsx";
import { ChatPersonCard } from "./ChatPersonCard.tsx";
import { ChatReactionsBar } from "./ChatReactionsBar.tsx";
import { ChatRepliesRow } from "./ChatRepliesRow.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

const LIKE = "👍";
const TOOLBAR_PADDING = [
  "",
  "group-hover:pr-10 group-focus-within:pr-10",
  "group-hover:pr-16 group-focus-within:pr-16",
] as const;

function describeHeadingPadding(args: {
  readonly isDelivered: boolean;
  readonly hasLike: boolean;
  readonly hasThread: boolean;
}): string {
  if (!args.isDelivered) return "";
  return TOOLBAR_PADDING[Number(args.hasLike) + Number(args.hasThread)] ?? "";
}

/** Shown on a message that comes into the inbox, while that is being chosen. */
function InboxMark({ msg }: { readonly msg: ChatEntry }) {
  const { reach } = useContext(ChatSpotlightContext);
  const comesIn = reach === "everything" || (reach === "mentions" && msg.highlighted);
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
        {props.isSending ? "Sending" : props.time}
      </span>
      <InboxMark msg={msg} />
    </div>
  );
}

/** Space above and below a row belongs to it, so the shade under the pointer never breaks. */
function describeRowSpace(props: { readonly isGroupStart: boolean; readonly isGroupEnd: boolean }) {
  return `${props.isGroupStart ? "pt-2" : "pt-px"} ${props.isGroupEnd ? "pb-2" : "pb-px"}`;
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
  const { onOpenThread, onToggleReaction } = actions;
  const isSending = msg.delivery?.state === "sending";
  const isDelivered = msg.delivery === undefined;
  const openThread =
    onOpenThread === undefined ? undefined : () => onOpenThread(msg.parentId ?? msg.id);
  const react =
    onToggleReaction === undefined || !isDelivered
      ? undefined
      : (emoji: string) => onToggleReaction(msg.id, emoji);
  const toolbarPadding = describeHeadingPadding({
    isDelivered,
    hasLike: react !== undefined,
    hasThread: openThread !== undefined,
  });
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
      <div className="w-9 shrink-0">
        {isGroupStart ? (
          <AuthorFace msg={msg} />
        ) : (
          <span className="relative block text-center text-[11px] leading-[22px] text-ink-muted tabular-nums">
            <span className="absolute inset-0 inline-flex items-center justify-center group-focus-within:opacity-0 group-hover:opacity-0">
              <InboxMark msg={msg} />
            </span>
            <span className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
              {msg.time}
            </span>
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {isSending && !isGroupStart && <span className="sr-only">Sending</span>}
        {isGroupStart && (
          <RowHeading
            msg={msg}
            time={props.time}
            isSending={isSending}
            toolbarPadding={toolbarPadding}
          />
        )}
        <div
          className={`text-[15px] leading-[22px] tracking-[-0.003em] [text-wrap:pretty] ${isSending ? "text-ink-muted" : "text-ink"}`}
        >
          <ChatMessageContent msg={msg} onOpenChannel={actions.onOpenChannel} />
        </div>
        <ChatDeliveryNote msg={msg} />
        <ChatReactionsBar reactions={msg.reactions} onToggleReaction={react} />
        {openThread !== undefined && <ChatRepliesRow msg={msg} onOpen={openThread} />}
      </div>
      {isDelivered && (
        <ChatMessageToolbar
          onOpenThread={openThread}
          isAboveRow={!isGroupStart}
          isLiked={msg.reactions.some((reaction) => reaction.emoji === LIKE && reaction.meReacted)}
          onLike={react === undefined ? undefined : () => react(LIKE)}
        />
      )}
    </div>
  );
}
