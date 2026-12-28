import { ChevronDown, ChevronRight } from "lucide-react";
import type { RefObject } from "react";

import type { AgentRowPlace } from "../lib/agentRows.ts";

const TOGGLE_CLASSES: Record<AgentRowPlace, { readonly icon: string; readonly gap: string }> = {
  pane: { icon: "w-4", gap: "gap-2" },
  dialog: { icon: "w-5", gap: "gap-[27px]" },
};

/** Opens and closes `AgentAdvanced`, and says when it holds something out of the ordinary. */
export function AgentAdvancedToggle(props: {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly place: AgentRowPlace;
  readonly isOpen: boolean;
  readonly note: string | undefined;
  readonly onToggle: () => void;
}) {
  const { icon, gap } = TOGGLE_CLASSES[props.place];
  const Chevron = props.isOpen ? ChevronDown : ChevronRight;
  return (
    <button
      ref={props.buttonRef}
      type="button"
      aria-expanded={props.isOpen}
      onClick={props.onToggle}
      className={`flex h-9 max-w-full shrink-0 cursor-pointer items-center self-start rounded-[9px] pr-2 text-left focus-visible:-outline-offset-2 ${gap}`}
    >
      <span className={`flex shrink-0 justify-center text-ink-muted ${icon}`}>
        <Chevron size={16} strokeWidth={1.85} />
      </span>
      <span className="flex min-w-0 items-baseline gap-2.5">
        <span className="text-[14px] font-semibold text-ink">Advanced</span>
        {!props.isOpen && props.note !== undefined && (
          <span className="truncate text-[13.5px] text-ink-muted">{props.note}</span>
        )}
      </span>
    </button>
  );
}
