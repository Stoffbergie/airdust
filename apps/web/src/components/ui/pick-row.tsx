import type { ReactNode } from "react";

/** One line in a picker: a picture or icon, a name, and a quiet note at the right. */
export function PickRow(props: {
  readonly label: string;
  readonly note?: string | undefined;
  readonly picture?: ReactNode;
  /** The line that Enter takes. */
  readonly isActive: boolean;
  readonly onPick: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onPick}
      className={`flex h-[38px] w-full cursor-pointer items-center gap-3 rounded-[9px] px-[11px] text-left text-[14px] font-medium text-ink hover:bg-soft ${
        props.isActive ? "bg-soft" : ""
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
