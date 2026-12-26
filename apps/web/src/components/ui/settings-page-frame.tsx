import type { ReactNode } from "react";

/** One page of Settings: its name on top, and rows that scroll as one with it. */
export function SettingsPageFrame(props: {
  readonly title: string;
  /** What stands before the name, like the way back and the icon of an app. */
  readonly lead?: ReactNode;
  /** What stands at the right of the name, before the X of the dialog. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={props.title}
      className="min-h-0 min-w-0 [scrollbar-width:none] overflow-y-auto px-7 pt-5 pb-6"
    >
      <header className="mb-3.5 flex h-8 items-center gap-2.5 pr-11">
        {props.lead}
        <h2 className="min-w-0 flex-1 truncate text-[20px] leading-7 font-[650] tracking-[-0.018em] text-ink">
          {props.title}
        </h2>
        {props.action}
      </header>
      {props.children}
    </section>
  );
}
