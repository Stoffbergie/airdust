import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";

/** How long a second click may take, which selects a word instead. */
const SECOND_CLICK_MS = 300;

/** Words that are quoted. Pressing a quote of another message goes to that message. */
export function ChatQuote(props: {
  readonly children: ReactNode;
  readonly onOpen?: (() => Promise<void>) | undefined;
}) {
  const { onOpen } = props;
  const [isLooking, setIsLooking] = useState(false);
  const timerRef = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const look = "border-l border-hairline-strong pl-3 text-[13px] leading-5 text-ink-secondary";
  if (onOpen === undefined) return <blockquote className={look}>{props.children}</blockquote>;
  const open = () => {
    if (isLooking) return;
    setIsLooking(true);
    void onOpen().finally(() => setIsLooking(false));
  };
  const openFromWords = (event: MouseEvent<HTMLElement>) => {
    clearTimeout(timerRef.current);
    const isOnOther = event.target instanceof Element && event.target.closest("a, button") !== null;
    const isSelecting = event.detail > 1 || getSelection()?.isCollapsed === false;
    if (!isOnOther && !isSelecting) timerRef.current = window.setTimeout(open, SECOND_CLICK_MS);
  };
  return (
    <blockquote
      className={`relative w-fit max-w-full transition-colors hover:text-ink ${look} ${isLooking ? "cursor-progress" : "cursor-pointer"}`}
    >
      {isLooking && (
        <span className="airdust-late absolute inset-y-0 -left-px w-0.5">
          <span className="block h-full animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
        </span>
      )}
      <button
        type="button"
        aria-label="Go to the quoted message"
        aria-disabled={isLooking}
        onClick={open}
        className="absolute inset-0 cursor-[inherit] rounded-[4px]"
      />
      <div role="presentation" onClick={openFromWords} className="relative">
        {props.children}
      </div>
    </blockquote>
  );
}
