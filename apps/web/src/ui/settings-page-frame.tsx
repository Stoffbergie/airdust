import { createContext, type ReactNode, useContext } from "react";

import { CloseButton } from "./controls/close-button.tsx";
import { HeaderWords } from "./header-words.tsx";

export const SettingsCloseContext = createContext<(() => void) | undefined>(undefined);

/** One page of Settings: a fixed header on top, and rows that scroll underneath it. */
export function SettingsPageFrame(props: {
  readonly title: string;
  /** What stands before the name, like the icon of an app. */
  readonly lead?: ReactNode;
  /** Quiet words beside the name. */
  readonly detail?: string | undefined;
  /** What stands at the right of the name, before the X of the dialog. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const onClose = useContext(SettingsCloseContext);
  return (
    <section aria-label={props.title} className="flex min-h-0 min-w-0 flex-col">
      <header className="flex shrink-0 items-center gap-2.5 pt-5 pr-[22px] pb-3.5 pl-7">
        {props.lead}
        <div className="flex min-w-0 flex-auto items-baseline gap-2.5">
          <h2 className="min-w-0 truncate text-[20px] leading-7 font-[650] tracking-[-0.018em] text-ink">
            {props.title}
          </h2>
          {props.detail !== undefined && (
            <span className="min-w-0 shrink-[2] truncate text-[13.5px] text-ink-muted">
              {props.detail}
            </span>
          )}
        </div>
        <HeaderWords level="window" page={props.title} />
        {props.action}
        {onClose !== undefined && <CloseButton label="Close settings" onClick={onClose} />}
      </header>
      <div className="min-h-0 flex-1 [scrollbar-width:none] overflow-y-auto px-7 pb-6">
        {props.children}
      </div>
    </section>
  );
}
