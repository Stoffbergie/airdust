interface ClashLineProps {
  /** Colour of the calendar the other event is in. Left out when the time is free. */
  readonly color?: string | undefined;
  /** What the line says, such as `Runs into`. */
  readonly label?: string | undefined;
  /** Name of the other event, the only part that is shortened when space is short. */
  readonly name?: string | undefined;
  /** What follows the name, such as `by 15 min`. */
  readonly detail?: string | undefined;
  /** What gets the person out of the clash, such as another time. */
  readonly wayOut?: { readonly label: string; readonly onClick: () => void } | undefined;
  readonly size?: "sm" | "md" | undefined;
}

const SIZE_CLASSES = {
  sm: {
    line: "min-h-[34px] gap-x-2.5 text-[13px] leading-[18px]",
    text: "flex-[1_1_7rem] gap-2",
    dot: "h-2 w-2",
    button: "h-7 px-[11px] text-[12.5px]",
  },
  md: {
    line: "min-h-9 gap-x-3.5 text-[14.5px] leading-5",
    text: "flex-[1_1_14rem] gap-2.5",
    dot: "h-[9px] w-[9px]",
    button: "h-[34px] px-[15px] text-[13.5px]",
  },
} as const;

/**
 * The one way a clash between two events reads: a dot in the colour of the other calendar, what it
 * runs into, and a grey button with the way out.
 */
export function ClashLine({ color, label, name, detail, wayOut, size = "md" }: ClashLineProps) {
  const classes = SIZE_CLASSES[size];
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-y-1.5 text-ink ${classes.line}`}>
      <span className={`flex max-w-max min-w-0 items-center ${classes.text}`}>
        <span
          aria-hidden="true"
          className={`shrink-0 rounded-full bg-ok ${classes.dot}`}
          style={color === undefined ? undefined : { background: color }}
        />
        <span role="status" className="flex min-w-0 gap-[0.28em] whitespace-nowrap">
          {label !== undefined && <span className="shrink-0">{label}</span>}
          {name !== undefined && (
            <span className="min-w-0 truncate" title={name}>
              {name}
            </span>
          )}
          {detail !== undefined && <span className="shrink-0">{detail}</span>}
        </span>
      </span>
      {wayOut !== undefined && (
        <button
          type="button"
          onClick={wayOut.onClick}
          className={`airdust-press shrink-0 cursor-pointer rounded-full bg-ink/7 font-semibold whitespace-nowrap text-ink hover:bg-soft-strong ${classes.button}`}
        >
          {wayOut.label}
        </button>
      )}
    </div>
  );
}
