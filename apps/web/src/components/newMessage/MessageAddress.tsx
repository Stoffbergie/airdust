import { UserPlus } from "lucide-react";
import type { ReactNode } from "react";

import { IconButton } from "../ui/icon-button.tsx";
import { WindowButtons } from "./WindowButtons.tsx";

/** The line over a new message: who gets it and with which app, and the ways out of it. */
export function MessageAddress(props: {
  readonly chosen: ReactNode;
  readonly way: ReactNode;
  /** `in` for a chat, `by` for a mail. */
  readonly link: "in" | "by";
  readonly onAdd: (() => void) | undefined;
  readonly onDiscard: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  return (
    <header className="flex shrink-0 items-start gap-1 pt-3.5 pr-4 pl-4">
      <div className="flex max-h-[148px] min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto">
        {props.chosen}
        <span className="px-1 text-[13.5px] text-ink-muted">{props.link}</span>
        {props.way}
        {props.onAdd !== undefined && (
          <IconButton label="Add someone" onClick={props.onAdd}>
            <UserPlus size={16} strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <WindowButtons onDiscard={props.onDiscard} onClose={props.onClose} />
    </header>
  );
}
