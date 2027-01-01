import type { ReactNode } from "react";

import { openLink } from "../../links/openLink.ts";

/** Something to go to from the details: what it is, with who or when under it. */
export function DetailsRow(props: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly note: string;
  /** Absent where it leads nowhere. */
  readonly onClick?: (() => void) | undefined;
  /** The page it opens, for the menu of a right click. */
  readonly href?: string | undefined;
}) {
  const words = (
    <>
      <span
        aria-hidden="true"
        className="inline-flex min-w-[18px] shrink-0 justify-center text-ink-muted"
      >
        {props.icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 text-[14px] leading-[18px] font-medium text-ink">
          {props.title}
        </span>
        <span className="truncate text-[12.5px] leading-[18px] text-ink-muted tabular-nums">
          {props.note}
        </span>
      </span>
    </>
  );
  const look = "-mx-2.5 flex min-h-[46px] items-center gap-3 rounded-[10px] px-2.5 text-left";
  const { href } = props;
  if (href !== undefined) {
    return (
      <a
        href={href}
        title={href}
        onClick={(event) => {
          event.preventDefault();
          openLink(href);
        }}
        className={`${look} cursor-pointer hover:bg-soft`}
      >
        {words}
      </a>
    );
  }
  if (props.onClick === undefined) return <div className={look}>{words}</div>;
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`${look} cursor-pointer hover:bg-soft`}
    >
      {words}
    </button>
  );
}
