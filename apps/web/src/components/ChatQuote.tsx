import { type MouseEvent, type ReactNode, useState } from "react";

/** Words that are quoted. Pressing a quote of another message goes to that message. */
export function ChatQuote(props: {
  readonly children: ReactNode;
  readonly onOpen?: (() => Promise<void>) | undefined;
}) {
  const { onOpen } = props;
  const [isLooking, setIsLooking] = useState(false);
  const look = "border-l border-hairline-strong pl-3 text-[13px] leading-5 text-ink-secondary";
  if (onOpen === undefined) return <blockquote className={look}>{props.children}</blockquote>;
  const open = () => {
    if (isLooking) return;
    setIsLooking(true);
    void onOpen().finally(() => setIsLooking(false));
  };
  const openFromWords = (event: MouseEvent<HTMLElement>) => {
    const isOnOther = event.target instanceof Element && event.target.closest("a, button") !== null;
    if (!isOnOther && getSelection()?.isCollapsed !== false) open();
  };
  return (
    <blockquote
      className={`relative w-fit max-w-full transition-colors hover:text-ink ${look} ${isLooking ? "cursor-progress opacity-60" : "cursor-pointer"}`}
    >
      <button
        type="button"
        aria-label="Go to the quoted message"
        disabled={isLooking}
        onClick={open}
        className="absolute inset-0 cursor-[inherit] rounded-[4px]"
      />
      <div role="presentation" onClick={openFromWords} className="relative">
        {props.children}
      </div>
    </blockquote>
  );
}
