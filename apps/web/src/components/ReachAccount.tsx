import type { ReactNode } from "react";

/** An account at the left and one choice at the right. */
export function ReachAccount(props: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly detail: string;
  readonly choice: ReactNode;
  readonly toggle?: ReactNode;
}) {
  return (
    <div className="flex min-h-[62px] flex-wrap items-center gap-x-3 py-2">
      <span className="flex w-6 shrink-0 justify-center">{props.icon}</span>
      <span className="min-w-[160px] flex-1 text-[14.5px] leading-5">
        <span className="block truncate font-semibold text-ink">{props.name}</span>
        <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
          {props.detail}
        </span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {props.choice}
        <span className="flex w-[26px] justify-end">{props.toggle}</span>
      </span>
    </div>
  );
}
