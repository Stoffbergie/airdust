import type { ReactNode } from "react";

function NameWithNote(props: { readonly label: string; readonly note: string | undefined }) {
  return (
    <>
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
    </>
  );
}

/**
 * One line in a picker: a picture or icon, a name, and a quiet note at the right. The list it is in
 * has a `HoverGlide` for its ground, which finds the active line by `data-active`.
 */
export function PickRow(props: {
  readonly id?: string | undefined;
  readonly isOption?: boolean | undefined;
  readonly label: string;
  readonly note?: string | undefined;
  /** Puts the note below the name, for one that is too long to stand beside it. */
  readonly isStacked?: boolean | undefined;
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
      className={`flex ${props.isStacked === true ? "h-[50px]" : "h-[38px]"} w-full cursor-pointer items-center gap-3 rounded-[9px] px-[11px] text-left text-[14px] font-medium ${
        props.isQuiet === true ? "text-ink-muted" : "text-ink"
      }`}
    >
      {props.picture !== undefined && (
        <span className="inline-flex shrink-0 text-ink-muted">{props.picture}</span>
      )}
      {props.isStacked === true ? (
        <span className="min-w-0 flex-1 leading-[18px]">
          <span title={props.label} className="block truncate">
            {props.label}
          </span>
          {props.note !== undefined && (
            <span
              title={props.note}
              className="block truncate text-[13px] font-normal text-ink-muted tabular-nums"
            >
              {props.note}
            </span>
          )}
        </span>
      ) : (
        <NameWithNote label={props.label} note={props.note} />
      )}
    </button>
  );
}
