import { useLayoutEffect, useRef } from "react";

import { type Followed, followHover } from "../../lib/followHover.ts";

const ACTIVE_ROW = '[aria-selected="true"], [data-active], [data-highlighted]';

type HoverGlideProps = {
  /** Its colour and corners, the same as those of the rows. */
  readonly className: string;
} & (
  | {
      /** A selector for the rows. */
      readonly rows: string;
      readonly follows?: Exclude<Followed, "active">;
    }
  | {
      /** A selector for the active row, for a list where the usual marks mean something else. */
      readonly rows?: string;
      readonly follows: "active";
    }
);

/**
 * The one highlight of a list, which glides behind the row under the pointer or the active one. Put
 * it first in the element that scrolls, with `relative isolate` on that element and no hover ground
 * on the rows.
 */
export function HoverGlide(props: HoverGlideProps) {
  const { rows = ACTIVE_ROW, follows = "pointer" } = props;
  const markRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (markRef.current === null) return;
    return followHover(markRef.current, { rows, follows });
  }, [rows, follows]);
  return (
    <div
      ref={markRef}
      aria-hidden="true"
      className={`airdust-hover-glide pointer-events-none absolute top-0 -z-10 ${props.className}`}
    />
  );
}
