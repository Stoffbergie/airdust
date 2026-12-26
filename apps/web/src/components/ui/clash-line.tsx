interface ClashLineProps {
  /** Colour of the calendar the other event is in. Left out when the time is free. */
  readonly color?: string | undefined;
  readonly label: string;
  /** What gets the person out of the clash, such as another time. */
  readonly wayOut?: { readonly label: string; readonly onClick: () => void } | undefined;
  readonly size?: "sm" | "md" | undefined;
}

const SIZE_CLASSES = {
  sm: {
    line: "min-h-[34px] gap-2 text-[13px] leading-[18px]",
    dot: "h-2 w-2",
    button: "h-7 px-[11px] text-[12.5px]",
  },
  md: {
    line: "min-h-9 gap-2.5 text-[14.5px] leading-5",
    dot: "h-[9px] w-[9px]",
    button: "h-[34px] px-[15px] text-[13.5px]",
  },
} as const;

/**
 * The one way a clash between two events reads: a dot in the colour of the other calendar, what it
 * runs into, and a grey button with the way out.
 */
export function ClashLine({ color, label, wayOut, size = "md" }: ClashLineProps) {
  const classes = SIZE_CLASSES[size];
  return (
    <div className={`flex min-w-0 items-center text-ink ${classes.line}`}>
      <span
        aria-hidden="true"
        className={`shrink-0 rounded-full bg-ok ${classes.dot}`}
        style={color === undefined ? undefined : { background: color }}
      />
      <span role="status" className="min-w-0 truncate" title={label}>
        {label}
      </span>
      {wayOut !== undefined && (
        <button
          type="button"
          onClick={wayOut.onClick}
          className={`airdust-press shrink-0 cursor-pointer rounded-full bg-ink/7 font-semibold whitespace-nowrap text-ink hover:bg-ink/12 ${classes.button}`}
        >
          {wayOut.label}
        </button>
      )}
    </div>
  );
}
