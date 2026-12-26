import { MessageCircle, ThumbsUp } from "lucide-react";

const ACTION_BUTTON =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[8px] text-[var(--toolbar-icon)] hover:bg-ink/7 hover:text-ink";

/** What can be done with a message, over its top right corner while the pointer or focus is on it. */
export function ChatMessageToolbar(props: {
  readonly onOpenThread: (() => void) | undefined;
  readonly onLike: (() => void) | undefined;
  readonly isLiked: boolean;
  /** Without a name on its first line, a row has words where the buttons would be. */
  readonly isAboveRow: boolean;
}) {
  if (props.onOpenThread === undefined && props.onLike === undefined) return null;
  return (
    <div
      className={`pointer-events-none absolute right-3 z-10 inline-flex rounded-[11px] bg-[var(--sheet-canvas)] p-0.5 opacity-0 shadow-[0_0_0_1px_var(--hairline-strong),var(--shadow-chip)] group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 ${props.isAboveRow ? "-top-[27px]" : "-top-px"}`}
    >
      {props.onLike !== undefined && (
        <button
          type="button"
          aria-label="Like"
          title="Like"
          aria-pressed={props.isLiked}
          onClick={props.onLike}
          className={ACTION_BUTTON}
        >
          <ThumbsUp size={17} strokeWidth={1.6} />
        </button>
      )}
      {props.onOpenThread !== undefined && (
        <button
          type="button"
          aria-label="Reply in thread"
          title="Reply in thread"
          onClick={props.onOpenThread}
          className={ACTION_BUTTON}
        >
          <MessageCircle size={17} strokeWidth={1.6} />
        </button>
      )}
    </div>
  );
}
