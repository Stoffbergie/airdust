import { useLayoutEffect, useRef } from "react";

import { followHover } from "../../lib/followHover.ts";

/**
 * The one highlight of a list, which glides behind the row under the pointer. Put it first in the
 * element that scrolls, with `relative isolate` on that element and no hover ground on the rows.
 */
export function HoverGlide(props: {
  /** A selector for the rows. */
  readonly rows: string;
  /** Its colour and corners, the same as those of the rows. */
  readonly className: string;
  readonly followsFocus?: boolean;
}) {
  const { rows, followsFocus = false } = props;
  const markRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (markRef.current === null) return;
    return followHover(markRef.current, { rows, followsFocus });
  }, [rows, followsFocus]);
  return (
    <div
      ref={markRef}
      aria-hidden="true"
      className={`airdust-hover-glide pointer-events-none absolute top-0 -z-10 ${props.className}`}
    />
  );
}
