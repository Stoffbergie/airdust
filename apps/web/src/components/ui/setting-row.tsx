import type { ReactNode } from "react";

/** A plain name at the left, a switch, choice or button at the right, and a hairline below. */
export function SettingRow(props: {
  readonly name: string;
  /** Quiet text beside the name, like an address or a number. */
  readonly note?: string | undefined;
  /** Full-width wrapped text below the row, for copy that should never be cut off. */
  readonly detail?: string | undefined;
  readonly icon?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="border-b border-hairline text-[14.5px] leading-5 last:border-b-0">
      <div className="flex min-h-[49px] w-full items-center gap-3">
        {props.icon !== undefined && (
          <span className="flex w-5 shrink-0 items-center justify-center text-ink-muted">
            {props.icon}
          </span>
        )}
        <span className="flex min-w-0 flex-1 items-center gap-3 py-2">
          <span className="min-w-0 font-medium text-ink">{props.name}</span>
          {props.note !== undefined && (
            <span className="min-w-0 shrink-[2] truncate text-[13.5px] text-ink-muted tabular-nums">
              {props.note}
            </span>
          )}
        </span>
        {props.children}
      </div>
      {props.detail !== undefined && (
        <p className="pb-3 text-[13.5px] leading-5 break-words text-ink-muted">{props.detail}</p>
      )}
    </div>
  );
}

/** Rows that belong together, under a small quiet heading when they need one. */
export function SettingGroup(props: {
  readonly heading?: string | undefined;
  /** A line under the heading, for what the names of the rows do not say. */
  readonly note?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section className="mb-[22px] last:mb-0">
      {props.heading !== undefined && (
        <h3 className="pb-1 text-[13px] leading-[18px] font-medium text-ink-muted">
          {props.heading}
        </h3>
      )}
      {props.note !== undefined && (
        <p className="pb-1 text-[13px] leading-[18px] text-ink-muted">{props.note}</p>
      )}
      {props.children}
    </section>
  );
}
