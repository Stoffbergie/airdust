import { type ComponentProps, useState } from "react";

import { findHistoryStart } from "@airdust/shared/mail/mailHistory";

import { Icon } from "../../../ui/icons/icon.tsx";
import { MailParagraphs } from "./MailParagraphs.tsx";
import { stayInPlace } from "./useConversationScroll.ts";

const PARAGRAPH_BREAK = "\n\n";

const splitParagraphs = (lines: ReadonlyArray<string>) =>
  lines.join("\n").trim().split(PARAGRAPH_BREAK);

/** The text of a mail without HTML, with the earlier mails that it repeats behind a button. */
export function MailOwnParagraphs(props: ComponentProps<typeof MailParagraphs>) {
  const [isFolded, setIsFolded] = useState(true);
  const lines = props.paragraphs.join(PARAGRAPH_BREAK).split("\n");
  const start = findHistoryStart(lines, true);
  if (start === undefined) return <MailParagraphs {...props} />;
  const label = isFolded ? "Show earlier mails" : "Hide earlier mails";
  return (
    <>
      <MailParagraphs {...props} paragraphs={splitParagraphs(lines.slice(0, start))} />
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={!isFolded}
        onClick={({ currentTarget }) => {
          stayInPlace(currentTarget);
          setIsFolded(!isFolded);
        }}
        className="flex h-[22px] w-[34px] cursor-pointer items-center justify-center rounded-full bg-ink/8 text-ink-secondary hover:bg-ink/14 hover:text-ink"
      >
        <Icon name="more" />
      </button>
      {!isFolded && (
        <MailParagraphs
          {...props}
          messageId={`${props.messageId}-earlier`}
          paragraphs={splitParagraphs(lines.slice(start))}
        />
      )}
    </>
  );
}
