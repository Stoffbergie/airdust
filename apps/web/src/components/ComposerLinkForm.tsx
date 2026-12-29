import { type FormEvent, useState } from "react";

import { readLinkTarget } from "../lib/linkTarget.ts";

const FIELD =
  "mb-1.5 flex h-[38px] items-center gap-2.5 rounded-[10px] bg-ink/5 px-3 text-[13px] text-ink-muted";
const INPUT =
  "min-w-0 flex-1 border-0 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none";

const BUTTON =
  "airdust-press h-9 flex-1 cursor-pointer rounded-full text-[14px] font-semibold disabled:cursor-default";

/** The words and the address of a link, starting from the ones it has or the selected words. */
export function ComposerLinkForm(props: {
  readonly initialText: string;
  readonly initialAddress: string;
  readonly onSave: (text: string, href: string) => void;
  /** Leaves the words without the link. Missing while the link is not there yet. */
  readonly onRemove: (() => void) | undefined;
}) {
  const { initialText, initialAddress, onRemove } = props;
  const [text, setText] = useState(initialText);
  const [address, setAddress] = useState(initialAddress);
  const isSameAddress = address === initialAddress && address !== "";
  const href = isSameAddress ? address : readLinkTarget(address);
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const isSameText = text === initialText && text.trim() !== "";
    const words = isSameText ? text : text.trim() || address.trim();
    if (href !== undefined) props.onSave(words, href);
  };
  return (
    <form onSubmit={handleSubmit}>
      <label className={FIELD}>
        Text
        <input value={text} onChange={(event) => setText(event.target.value)} className={INPUT} />
      </label>
      <label className={FIELD}>
        Link
        <input
          data-link-address
          value={address}
          placeholder="Paste or type a link"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setAddress(event.target.value)}
          className={INPUT}
        />
      </label>
      <div className="mt-0.5 flex gap-2">
        {onRemove !== undefined && (
          <button
            type="button"
            onClick={onRemove}
            className={`${BUTTON} bg-soft text-ink hover:bg-soft-strong`}
          >
            Remove link
          </button>
        )}
        <button
          type="submit"
          disabled={href === undefined}
          className={`${BUTTON} bg-accent text-accent-fg enabled:hover:bg-accent-deep disabled:bg-ink/9 disabled:text-ink-muted`}
        >
          {onRemove === undefined ? "Add link" : "Save link"}
        </button>
      </div>
    </form>
  );
}
