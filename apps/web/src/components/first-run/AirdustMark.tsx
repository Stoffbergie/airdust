import type { CSSProperties } from "react";

/** The icon of Airdust, in the unit of the welcome. */
export function AirdustMark({ side }: { readonly side: number }) {
  return (
    <span className="first-run-mark" style={{ "--side": side } as CSSProperties}>
      <img src="/icons/airdust-carbon.svg" alt="" />
    </span>
  );
}
