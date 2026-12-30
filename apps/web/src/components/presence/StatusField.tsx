import { useState } from "react";

import { focusOnShow } from "../../lib/focusOnShow.ts";
import { EmojiPicker } from "../EmojiPicker.tsx";

/** The emoji and the words of a status, typed as one line. */
export function StatusField(props: {
  readonly emoji: string;
  readonly text: string;
  /** Goes on with the typing that began in another field. */
  readonly takesFocus?: boolean;
  readonly onChange: (next: { readonly emoji: string; readonly text: string }) => void;
}) {
  const { emoji, text, onChange } = props;
  const [isPicking, setIsPicking] = useState(false);
  return (
    <div className="flex h-11 items-center gap-1.5 rounded-[11px] bg-soft pr-3 pl-1.5">
      <EmojiPicker
        trigger={
          <button
            type="button"
            aria-label="Choose an emoji"
            className="flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[19px] hover:bg-ink/7"
          >
            {emoji}
          </button>
        }
        isOpen={isPicking}
        onOpenChange={setIsPicking}
        accountId={undefined}
        onPick={(choice) => onChange({ emoji: choice.text, text })}
      />
      <input
        ref={props.takesFocus === true ? focusOnShow : undefined}
        type="text"
        aria-label="What are you up to?"
        placeholder="What are you up to?"
        autoComplete="off"
        maxLength={100}
        value={text}
        onChange={(event) => onChange({ emoji, text: event.target.value })}
        className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted"
      />
    </div>
  );
}
