import { type MouseEvent, type ReactNode, useState } from "react";

/** Words that are quoted. Pressing a quote of another message goes to that message. */
export function ChatQuote(props: {
  readonly children: ReactNode;
  /** A click on the words may still become a double click, which selects one. */
  readonly onOpen?: ((isClick: boolean) => Promise<void>) | undefined;
}) {
  const { onOpen } = props;
  const [isLooking, setIsLooking] = useState(false);
  const look = "border-l border-hairline-strong pl-3 text-[13px] leading-5 text-ink-secondary";
  if (onOpen === undefined) return <blockquote className={look}>{props.children}</blockquote>;
  const open = (isClick: boolean) => {
    if (isLooking) return;
    setIsLooking(true);
    void onOpen(isClick).finally(() => setIsLooking(false));
  };
  const openFromWords = (event: MouseEvent<HTMLElement>) => {
    const isOnOther = event.target instanceof Element && event.target.closest("a, button") !== null;
    const isSelecting = event.detail > 1 || getSelection()?.isCollapsed === false;
    if (!isOnOther && !isSelecting) open(true);
  };
  return (
    <blockquote
      className={`relative w-fit max-w-full transition-colors hover:text-ink ${look} ${isLooking ? "cursor-progress" : "cursor-pointer"}`}
    >
      {isLooking && (
        <span className="absolute inset-y-0 -left-px w-0.5 animate-[airdust-appear_0ms_450ms_both]">
          <span className="block h-full animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
        </span>
      )}
      <button
        type="button"
        aria-label="Go to the quoted message"
        aria-disabled={isLooking}
        onClick={() => open(false)}
        className="absolute inset-0 cursor-[inherit] rounded-[4px]"
      />
      <div role="presentation" onClick={openFromWords} className="relative">
        {props.children}
      </div>
    </blockquote>
  );
}
