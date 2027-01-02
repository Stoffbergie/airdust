import type { RefObject } from "react";

import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { useSavedReply } from "../../writing/drafts/savedDrafts.ts";

/** The message that the text in a chat box answers, above that text, while it answers one. */
export function AnsweredLine(props: {
  readonly boxKey: string;
  readonly boxRef: RefObject<HTMLElement | null>;
  /** Whether the text goes out without this message, which WhatsApp cannot quote. */
  readonly lacksQuote: boolean;
}) {
  const { answered, update } = useSavedReply(props.boxKey);
  const note = props.lacksQuote && (
    <p role="status" className="px-4 pt-2 text-[13px] leading-5 text-balance text-ink-muted">
      WhatsApp can’t quote this one, so it goes out without
    </p>
  );
  if (answered === undefined) return note;
  const { author, text } = answered;
  const remove = () => {
    update({ answered: undefined });
    props.boxRef.current?.focus();
  };
  return (
    <>
      <div className="flex items-center gap-2 pt-2 pr-2 pl-4 text-[13px] leading-5">
        <Icon name="reply" size="small" className="text-ink-muted" />
        <p aria-label={`Replying to ${author}`} className="min-w-0 flex-1 truncate text-ink-muted">
          <span className="font-semibold text-ink-secondary">{author}</span> {text}
        </p>
        <IconButton label="Remove the quote" onClick={remove}>
          <Icon name="x" size="small" />
        </IconButton>
      </div>
      {note}
    </>
  );
}
