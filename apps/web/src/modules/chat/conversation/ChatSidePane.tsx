import { type KeyboardEvent, type ReactNode, type RefObject, useRef } from "react";

import { HeaderWords } from "../../../ui/header-words.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { PaneDivider } from "../../../ui/pane-divider.tsx";
import { useReturnedFocus } from "./useReturnedFocus.ts";

/**
 * Pane beside a conversation. It lies over the conversation where both do not fit, and else leaves
 * it the 360px that the header of a muted chat with all its buttons needs.
 */
export function ChatSidePane(props: {
  readonly title: string;
  readonly closeLabel: string;
  /** Goes up each time it is picked itself: it takes the keyboard then, so that Escape closes it. */
  readonly focusCount?: number;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const paneRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useReturnedFocus(paneRef, closeButtonRef, props.messageBoxRef, props.focusCount ?? 0);
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    props.onClose();
  };
  return (
    <aside
      ref={paneRef}
      onKeyDown={closeOnEscape}
      className="airdust-side-pane @container relative flex w-[var(--chosen-side,min(392px,46%))] max-w-[min(60%,100%-360px)] shrink-0 flex-col border-l border-hairline @max-[700px]/chat:absolute @max-[700px]/chat:inset-x-0 @max-[700px]/chat:inset-y-0 @max-[700px]/chat:z-10 @max-[700px]/chat:w-full @max-[700px]/chat:max-w-none @max-[700px]/chat:border-l-0"
    >
      <header className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-hairline pr-[18px] pl-6">
        <h3 className="min-w-0 truncate text-[15px] font-[650] text-ink">{props.title}</h3>
        <HeaderWords level="beside" page={props.title} />
        <button
          ref={closeButtonRef}
          type="button"
          onClick={props.onClose}
          aria-label={props.closeLabel}
          className="airdust-press inline-flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
        >
          <Icon name="x" />
        </button>
      </header>
      {props.children}
      <PaneDivider
        pane="side"
        label={`Resize ${props.title.toLowerCase()}`}
        edge="left"
        className="@max-[700px]/chat:hidden"
      />
    </aside>
  );
}
