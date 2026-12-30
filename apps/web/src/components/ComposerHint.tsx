import type { WrittenText } from "@airdust/contracts";

import { hasContent } from "../lib/draftText.ts";
import type { WaitingText } from "../lib/useWaitingText.ts";
import { WaitingTextLine } from "./WaitingTextLine.tsx";

/** The grey words in a text box: a suggested reply, or what the empty box is for. */
export function ComposerHint(props: {
  readonly written: WrittenText;
  readonly placeholder: string;
  readonly waiting: WaitingText | undefined;
  readonly className: string;
}) {
  const { written, waiting, className } = props;
  const isEmpty =
    !hasContent(written) && written.length < 2 && written.every(({ kind }) => kind === "text");
  return (
    <>
      {isEmpty && waiting?.isShown !== true && (
        <span
          aria-hidden="true"
          className={`pointer-events-none truncate text-[15px] leading-6 text-ink-muted [grid-area:1/1] group-has-[ul,ol,blockquote]:hidden ${className}`}
        >
          {props.placeholder}
        </span>
      )}
      {waiting !== undefined && <WaitingTextLine waiting={waiting} className={className} />}
    </>
  );
}
