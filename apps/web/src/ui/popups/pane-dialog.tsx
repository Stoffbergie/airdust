import type { ComponentProps, ReactNode } from "react";

import { HeaderWords } from "../header-words.tsx";
import { PaneDivider } from "../pane-divider.tsx";
import { OverlayShell } from "./overlay-shell.tsx";

const TITLE_CLASS =
  "w-full shrink-0 text-[27px] leading-[34px] font-[650] tracking-[-0.024em] text-ink";

const RESIZABLE_SIDE =
  "airdust-side-dialog grid-cols-[minmax(0,1fr)_min(var(--chosen-day,340px),50%)]";
const FIXED_SIDE =
  "grid-cols-[minmax(0,1fr)_340px] stacked:auto-rows-max stacked:grid-cols-1 stacked:overflow-y-auto";

/** The title of a `PaneDialog` as something you type, for what is still being named. */
export function PaneTitleInput(props: ComponentProps<"input">) {
  return (
    <input
      {...props}
      className={`${TITLE_CLASS} border-0 bg-transparent p-0 outline-none placeholder:text-ink-muted focus-visible:outline-none`}
    />
  );
}

/**
 * A dialog that asks for something: a big title, `FieldRow`s, and the buttons at the bottom right.
 * `side` adds a panel at the right with the live result, like the day of an event.
 */
export function PaneDialog(props: {
  readonly label: string;
  /** Left out when the title is the label. */
  readonly title?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly side?: ReactNode;
  /** For a side of one size, which goes below the rest when they do not fit next to each other. */
  readonly isSideFixed?: boolean;
  readonly isBusy?: boolean | undefined;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
}) {
  const hasSide = props.side !== undefined;
  const isSideFixed = props.isSideFixed === true;
  const sideColumns = isSideFixed ? FIXED_SIDE : RESIZABLE_SIDE;
  return (
    <OverlayShell
      title={props.label}
      onClose={props.isBusy === true ? () => undefined : props.onClose}
      widthClass={hasSide ? "w-[892px]" : "w-[560px]"}
      heightClass={hasSide ? "h-[min(612px,calc(100vh-32px))]" : "h-fit max-h-[calc(100vh-32px)]"}
    >
      <form
        className={`grid min-h-0 flex-1 ${hasSide ? sideColumns : "grid-cols-1 grid-rows-[minmax(0,1fr)]"}`}
        onSubmit={(event) => {
          event.preventDefault();
          if (event.target === event.currentTarget) props.onSubmit();
        }}
      >
        <fieldset
          disabled={props.isBusy}
          className="flex min-h-0 min-w-0 flex-col px-[26px] pt-[26px] pb-5"
        >
          {props.title ?? <h2 className={TITLE_CLASS}>{props.label}</h2>}
          <div className="mt-[22px] flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto">
            {props.children}
          </div>
          {props.footer !== undefined && (
            <footer className="flex shrink-0 items-center justify-end gap-1.5 pt-3.5">
              <HeaderWords level="window" page={props.label} />
              {props.footer}
            </footer>
          )}
        </fieldset>
        {hasSide && (
          <section
            inert={props.isBusy === true}
            className={`relative flex min-h-0 min-w-0 flex-col border-l border-hairline bg-pane ${isSideFixed ? "stacked:min-h-[420px] stacked:border-t stacked:border-l-0" : ""}`}
          >
            {props.side}
            {!isSideFixed && <PaneDivider pane="day" label="Resize day" edge="left" />}
          </section>
        )}
      </form>
    </OverlayShell>
  );
}
