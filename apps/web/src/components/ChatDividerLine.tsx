import { CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";

/** Line across a conversation where a day, the unread messages or the replies start. */
export function ChatDividerLine(props: {
  readonly label?: string | undefined;
  readonly isUnreadStart?: boolean | undefined;
}) {
  const isUnreadStart = props.isUnreadStart === true;
  return (
    <div
      className={`flex items-center gap-3 pt-6 text-[12px] leading-4 font-medium text-ink-muted ${CHAT_TEXT_EDGE}`}
    >
      {props.label !== undefined && <span>{props.label}</span>}
      {isUnreadStart && <span className="font-semibold text-ink">New</span>}
      <span className={`h-px flex-1 ${isUnreadStart ? "bg-hairline-strong" : "bg-hairline"}`} />
    </div>
  );
}
