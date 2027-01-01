import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { type KeptToneView, LONGEST_TONE } from "@airdust/contracts";

import { useKeptTones } from "../lib/useKeptTones.ts";
import { DetailsSection } from "./chatDetails/DetailsSection.tsx";
import { ActionButton } from "./ui/action-button.tsx";

type ChangeTone = ReturnType<typeof useKeptTones>["change"];

function ToneField(props: {
  readonly tone: KeptToneView;
  readonly onChange: ChangeTone;
  readonly onClose: () => void;
}) {
  const { tone, onClose } = props;
  const [words, setWords] = useState(tone.words);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => fieldRef.current?.focus(), []);
  const save = async () => {
    if (await props.onChange(tone, words)) onClose();
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  return (
    <div onKeyDown={closeOnEscape} className="rounded-[12px] bg-ink/5 p-2.5">
      <textarea
        ref={fieldRef}
        aria-label="Your tone"
        value={words}
        maxLength={LONGEST_TONE}
        onChange={(event) => setWords(event.target.value)}
        className="block field-sizing-content max-h-[160px] min-h-[44px] w-full resize-none bg-transparent px-1 text-[14px] leading-[21px] text-ink outline-none"
      />
      <div className="mt-1.5 flex justify-end gap-1.5">
        <ActionButton tone="ghost" size="sm" onClick={onClose}>
          Cancel
        </ActionButton>
        <ActionButton
          tone="soft"
          size="sm"
          disabled={words.trim() === ""}
          onClick={() => void save()}
        >
          Save
        </ActionButton>
      </div>
    </div>
  );
}

const QUIET = "shrink-0 cursor-pointer text-[13px] text-ink-muted hover:text-ink";

function ToneRow({
  tone,
  isNamed,
  onChange,
}: {
  readonly tone: KeptToneView;
  readonly isNamed: boolean;
  readonly onChange: ChangeTone;
}) {
  const [isOpen, setIsOpen] = useState(false);
  if (isOpen) return <ToneField tone={tone} onChange={onChange} onClose={() => setIsOpen(false)} />;
  return (
    <div className="flex items-start gap-3 text-[14px] leading-[21px]">
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere] text-ink">
        {isNamed && <span className="text-ink-muted">{tone.receiver}: </span>}
        {tone.words}
      </p>
      <button type="button" className={QUIET} onClick={() => setIsOpen(true)}>
        Change
      </button>
      <button type="button" className={QUIET} onClick={() => void onChange(tone, "")}>
        Clear
      </button>
    </div>
  );
}

/** What the person told an agent about how they talk to someone. Nothing when they never did. */
export function KeptTone(props: {
  /** The chat, or the mail addresses. */
  readonly receivers: ReadonlyArray<string>;
  /** The mail account that writes to these addresses. */
  readonly accountId?: string;
}) {
  const { tones, change } = useKeptTones(props.receivers, props.accountId);
  if (tones.length === 0) return null;
  return (
    <DetailsSection title="Your tone, as you told an agent">
      {tones.map((tone) => (
        <ToneRow
          key={`${tone.accountId} ${tone.receiver}`}
          tone={tone}
          isNamed={props.receivers.length > 1}
          onChange={change}
        />
      ))}
    </DetailsSection>
  );
}
