import { X } from "lucide-react";
import { type ReactNode, type RefObject, useRef } from "react";

import { useReturnedFocus } from "../lib/useReturnedFocus.ts";

/** Pane beside a conversation. It lies over the conversation where both do not fit. */
export function ChatSidePane(props: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly closeLabel: string;
  readonly messageBoxRef: RefObject<HTMLTextAreaElement | null>;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const paneRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useReturnedFocus(paneRef, closeButtonRef, props.messageBoxRef);
  return (
    <aside
      ref={paneRef}
      className="@container flex w-[392px] max-w-[46%] shrink-0 flex-col border-l border-hairline bg-[var(--sheet-canvas)] @max-[700px]/chat:absolute @max-[700px]/chat:inset-x-0 @max-[700px]/chat:inset-y-0 @max-[700px]/chat:z-10 @max-[700px]/chat:w-full @max-[700px]/chat:max-w-none @max-[700px]/chat:border-l-0"
    >
      <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-hairline pr-4 pl-6">
        <h3 className="flex min-w-0 items-baseline gap-2 text-[14px] font-semibold text-ink">
          <span className="shrink-0">{props.title}</span>
          {props.note !== undefined && (
            <span className="truncate text-[12.5px] font-normal text-ink-muted">{props.note}</span>
          )}
        </h3>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={props.onClose}
          aria-label={props.closeLabel}
          className="airdust-press inline-flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
        >
          <X size={16} strokeWidth={2} />
        </button>
      </header>
      {props.children}
    </aside>
  );
}
