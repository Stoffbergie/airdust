import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

import { HeaderWords } from "../../../ui/header-words.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { PaneDivider } from "../../../ui/pane-divider.tsx";
import { useReturnedFocus } from "./useReturnedFocus.ts";

const HEADER_BUTTON =
  "airdust-press inline-flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

/** A page that lies over what the pane started with. */
export interface PanePage {
  /** No other page that is open has it. */
  readonly number: number;
  readonly title: string;
  readonly content: ReactNode;
}

/** The pages that were opened in a pane, the last one in front. */
export interface PanePages {
  readonly opened: ReadonlyArray<PanePage>;
  /** While the last one slides away. */
  readonly isLeaving: boolean;
  readonly onBack: () => void;
  /** Once it is gone. */
  readonly onLeft: () => void;
}

const NO_PAGES: PanePages = {
  opened: [],
  isLeaving: false,
  onBack: () => undefined,
  onLeft: () => undefined,
};

function PaneHeader(props: {
  readonly title: string;
  readonly closeLabel: string;
  readonly closeButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onBack?: () => void;
  readonly onClose: () => void;
  /** Where the header says what just happened. */
  readonly words: ReactNode;
}) {
  return (
    <header
      className={`airdust-drag-region flex h-[54px] shrink-0 items-center gap-3 border-b border-hairline pr-[18px] ${props.onBack === undefined ? "pl-6" : "pl-[18px]"}`}
    >
      {props.onBack !== undefined && (
        <button
          type="button"
          data-pane-back
          onClick={props.onBack}
          aria-label="Back"
          className={`${HEADER_BUTTON} -mr-1.5`}
        >
          <Icon name="chevron-left" />
        </button>
      )}
      <h3 className="mr-auto min-w-0 truncate text-[15px] font-[650] text-ink">{props.title}</h3>
      {props.words}
      <button
        ref={props.closeButtonRef}
        type="button"
        onClick={props.onClose}
        aria-label={props.closeLabel}
        className={HEADER_BUTTON}
      >
        <Icon name="x" />
      </button>
    </header>
  );
}

/**
 * One page over the others. It takes the keyboard, in its search field when it has one, and gives
 * it back to what opened it as it leaves.
 */
function PageLayer(props: {
  readonly isBehind: boolean;
  readonly isLeaving: boolean;
  readonly onLeft: () => void;
  readonly children: ReactNode;
}) {
  const { isBehind, isLeaving, onLeft } = props;
  const layerRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    openerRef.current ??= document.activeElement;
    const layer = layerRef.current;
    const field = layer?.querySelector<HTMLElement>("input");
    const backButton = layer?.querySelector<HTMLElement>("[data-pane-back]");
    (field ?? backButton)?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (!isLeaving) return;
    if (openerRef.current instanceof HTMLElement) openerRef.current.focus({ preventScroll: true });
  }, [isLeaving]);
  return (
    <div
      ref={layerRef}
      inert={isBehind || isLeaving}
      data-behind={isBehind ? "" : undefined}
      data-leaving={isLeaving ? "" : undefined}
      onAnimationEnd={(event) => {
        if (isLeaving && event.target === event.currentTarget) onLeft();
      }}
      className="airdust-sheet-canvas airdust-pane-layer airdust-pane-page absolute inset-0 flex flex-col"
    >
      {props.children}
    </div>
  );
}

/**
 * Pane beside a conversation. It lies over the conversation where both do not fit, and else leaves
 * it the 360px that the header of a chat with all its buttons needs. Pages open over what it starts
 * with, which stays as it was scrolled.
 */
export function ChatSidePane(props: {
  readonly title: string;
  readonly closeLabel: string;
  /** Goes up each time it is picked itself: it takes the keyboard then, so that Escape closes it. */
  readonly focusCount?: number;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly pages?: PanePages;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { title, closeLabel, onClose, pages = NO_PAGES } = props;
  const paneRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useReturnedFocus(paneRef, closeButtonRef, props.messageBoxRef, props.focusCount ?? 0);
  const inFront = pages.isLeaving ? pages.opened.length - 1 : pages.opened.length;
  const leaveOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;
    if (inFront > 0) pages.onBack();
    else onClose();
  };
  const words = <HeaderWords level="beside" page={title} />;
  return (
    <aside
      ref={paneRef}
      onKeyDown={leaveOnEscape}
      className="airdust-side-pane @container relative flex w-[var(--chosen-side,min(392px,46%))] max-w-[min(60%,100%-360px)] shrink-0 flex-col border-l border-hairline @max-[700px]/chat:absolute @max-[700px]/chat:inset-x-0 @max-[700px]/chat:inset-y-0 @max-[700px]/chat:z-10 @max-[700px]/chat:w-full @max-[700px]/chat:max-w-none @max-[700px]/chat:border-l-0"
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          inert={inFront > 0}
          data-behind={inFront > 0 ? "" : undefined}
          className="airdust-pane-layer absolute inset-0 flex flex-col"
        >
          <PaneHeader
            title={title}
            closeLabel={closeLabel}
            closeButtonRef={closeButtonRef}
            onClose={onClose}
            words={inFront === 0 && words}
          />
          {props.children}
        </div>
        {pages.opened.map((page, index) => (
          <PageLayer
            key={page.number}
            isBehind={index + 1 < inFront}
            isLeaving={index >= inFront}
            onLeft={pages.onLeft}
          >
            <PaneHeader
              title={page.title}
              closeLabel={closeLabel}
              onBack={pages.onBack}
              onClose={onClose}
              words={index + 1 === inFront && words}
            />
            {page.content}
          </PageLayer>
        ))}
      </div>
      <PaneDivider
        pane="side"
        label={`Resize ${title.toLowerCase()}`}
        edge="left"
        className="@max-[700px]/chat:hidden"
      />
    </aside>
  );
}
