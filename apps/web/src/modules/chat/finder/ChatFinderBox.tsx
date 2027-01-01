import { type KeyboardEvent, type RefObject, useEffect, useRef } from "react";

import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { ChatFinder } from "./useChatFinder.ts";

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

/** The box in place of the title of the list, to find a chat by its name or by who is in it. */
export function ChatFinderBox(props: {
  readonly finder: ChatFinder;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly onOpenPointed: () => void;
}) {
  const { finder, boxRef } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (finder.isOpen) inputRef.current?.focus({ preventScroll: true });
  }, [finder.isOpen, inputRef]);
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const step = ARROW_STEPS[event.key];
    if (step === undefined && event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    if (step === undefined) props.onOpenPointed();
    else finder.movePointer(step);
  };
  return (
    <search
      ref={boxRef}
      inert={!finder.isOpen}
      className="absolute inset-x-2.5 top-[10px] z-[3] flex h-[34px] items-center gap-2 rounded-[9px] bg-surface-selected pr-0.5 pl-2.5 text-ink-muted"
    >
      <Icon name="search" />
      <input
        ref={inputRef}
        type="text"
        value={finder.text}
        aria-label="Find a chat or person"
        placeholder="Find a chat or person"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => finder.changeText(event.target.value)}
        onKeyDown={handleKeyDown}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
      />
      <IconButton label="Close" onClick={finder.close}>
        <Icon name="x" />
      </IconButton>
    </search>
  );
}
