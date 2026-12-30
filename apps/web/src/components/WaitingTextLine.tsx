import type { WaitingText } from "../lib/useWaitingText.ts";

/** The rest of a suggested reply behind the cursor, with the key that writes it. */
export function WaitingTextLine(props: {
  readonly waiting: WaitingText;
  readonly className: string;
}) {
  const { typed, rest, isShown, id, measure, onTake } = props.waiting;
  return (
    <div
      key={`${typed}${rest}`}
      id={id}
      className={`pointer-events-none min-w-0 [grid-area:1/1] group-has-[ul,ol,blockquote]:hidden ${isShown ? "" : "invisible"} ${props.className}`}
    >
      <div
        ref={measure}
        className="flex items-center overflow-hidden text-[15px] leading-6 whitespace-pre text-ink-muted"
      >
        <span className="invisible">{typed}</span>
        <span>{rest}</span>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Use this reply"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onTake}
          className="pointer-events-auto relative z-[1] ml-2 h-5 shrink-0 cursor-pointer rounded-[6px] bg-ink/8 px-1.5 text-[11.5px] leading-5 font-medium text-ink-secondary hover:text-ink"
        >
          Tab
        </button>
      </div>
    </div>
  );
}
