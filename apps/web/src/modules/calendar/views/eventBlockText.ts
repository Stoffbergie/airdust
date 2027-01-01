interface EventBlockText {
  readonly padding: string;
  readonly title: string;
  readonly detail: string;
  /** Where the title and the line under it end, which the three classes above add up to. */
  readonly endPx: number;
  readonly cue: string;
  /** The height that `cue` sets. */
  readonly cuePx: number;
}

/** How the text in a meeting is set. The time counted to it is placed clear of these lines. */
export const EVENT_BLOCK_TEXT: Readonly<Record<"compact" | "regular", EventBlockText>> = {
  compact: {
    padding: "py-[5px]",
    title: "text-[11.5px] leading-[14px]",
    detail: "text-[10.5px] leading-3.5 tabular-nums",
    endPx: 36,
    cue: "h-4 px-[7px] text-[11px] leading-4",
    cuePx: 16,
  },
  regular: {
    padding: "py-[7px]",
    title: "text-[13px] leading-[17px]",
    detail: "text-[11.5px] leading-4",
    endPx: 43,
    cue: "h-[18px] px-[11px] text-[12.5px] leading-[18px]",
    cuePx: 18,
  },
};
