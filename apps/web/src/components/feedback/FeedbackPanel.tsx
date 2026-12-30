import { ChevronLeft } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";

import { closeFeedback } from "../../lib/feedback/feedbackActions.ts";
import { useFeedback } from "../../lib/feedback/feedbackState.ts";
import { CloseButton } from "../ui/close-button.tsx";

const CORNER_CLASS =
  "airdust-raised fixed bottom-[calc(var(--notices-height,0px)+12px)] left-[calc(var(--sidebar-width)+8px)] z-[46] max-h-[calc(100vh-var(--notices-height,0px)-24px)] max-w-[calc(100vw-var(--sidebar-width)-20px)] rounded-[16px] shadow-[var(--shadow-modal)] [--sidebar-width:inherit]";

/**
 * The corner beside the Feedback button. The app behind it stays usable, shortcuts included, so
 * that someone can show the problem while they write about it. From a dialog it is one itself.
 */
export function FeedbackPanel(props: {
  readonly title: string;
  readonly isWide?: boolean;
  readonly onBack?: (() => void) | undefined;
  readonly dropHandlers?: Pick<ComponentProps<"section">, "onDragOver" | "onDrop" | "onPaste">;
  readonly buttons: ReactNode;
  readonly children: ReactNode;
}) {
  const { problem, isOverDialog } = useFeedback();
  const placeClass = isOverDialog ? "min-h-0 max-w-full" : CORNER_CLASS;
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const focused = document.activeElement;
    const isElsewhere = focused !== document.body && focused?.closest("[data-feedback]") === null;
    if (!isElsewhere) panelRef.current?.focus();
  }, []);
  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      data-feedback
      aria-label={props.title}
      {...props.dropHandlers}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing)
          return;
        event.stopPropagation();
        closeFeedback();
      }}
      className={`airdust-no-drag flex flex-col px-[18px] pt-4 pb-[18px] text-[14px] leading-5 text-ink outline-none ${placeClass} ${props.isWide === true ? "w-[640px]" : "w-[400px]"}`}
    >
      <header className="flex h-7 shrink-0 items-center gap-1">
        {props.onBack !== undefined && (
          <button
            type="button"
            aria-label="Back"
            onClick={props.onBack}
            className="airdust-press -ml-2 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-soft hover:text-ink"
          >
            <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
        <h2 className="mr-auto text-[17px] leading-6 font-[650] tracking-[-0.015em]">
          {props.title}
        </h2>
        <span className="-mr-1.5">
          <CloseButton label="Close" onClick={closeFeedback} />
        </span>
      </header>
      <div className="mt-3 flex min-h-0 flex-col gap-3.5 overflow-y-auto">{props.children}</div>
      <p role="alert" className="mt-3 text-[13px] text-danger empty:hidden">
        {problem}
      </p>
      <footer className="mt-4 flex shrink-0 items-center justify-end gap-1.5 empty:hidden">
        {props.buttons}
      </footer>
    </section>
  );
}
