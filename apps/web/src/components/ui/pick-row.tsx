import type { ReactNode } from "react";

/**
 * One line in a picker: a picture or icon, a name, and a quiet note at the right. The list it is in
 * has a `HoverGlide` for its ground, which finds the active line by `data-active`.
 */
export function PickRow(props: {
  readonly id?: string | undefined;
  readonly isOption?: boolean | undefined;
  readonly label: string;
  readonly note?: string | undefined;
  readonly picture?: ReactNode;
  /** For something that can be chosen but is no good now, like a room that is taken. */
  readonly isQuiet?: boolean | undefined;
  /** The line that Enter takes. */
  readonly isActive: boolean;
  readonly onPick: () => void;
}) {
  return (
    <button
      id={props.id}
      type="button"
      role={props.isOption === true ? "option" : undefined}
      aria-selected={props.isOption === true ? props.isActive : undefined}
      data-active={props.isActive ? "" : undefined}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onPick}
      className={`flex h-[38px] w-full cursor-pointer items-center gap-3 rounded-[9px] px-[11px] text-left text-[14px] font-medium ${
        props.isQuiet === true ? "text-ink-muted" : "text-ink"
      }`}
    >
      {props.picture !== undefined && (
        <span className="inline-flex shrink-0 text-ink-muted">{props.picture}</span>
      )}
      <span
        title={props.label}
        className={`min-w-0 truncate ${props.note === undefined ? "flex-1" : "max-w-[60%] shrink-0"}`}
      >
        {props.label}
      </span>
      {props.note !== undefined && (
        <span
          title={props.note}
          className="ml-auto min-w-0 truncate text-[13px] font-normal text-ink-muted tabular-nums"
        >
          {props.note}
        </span>
      )}
    </button>
  );
}
