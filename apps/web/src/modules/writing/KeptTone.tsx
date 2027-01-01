import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { type KeptToneView, LONGEST_TONE } from "@airdust/contracts";

import { ActionButton } from "../../ui/controls/action-button.tsx";
import { DetailsSection } from "../chat/details/DetailsSection.tsx";
import { type ToneQuestion, useKeptTones } from "./useKeptTones.ts";

type ChangeTone = ReturnType<typeof useKeptTones>["change"];

function ToneField(props: {
  readonly tone: KeptToneView;
  readonly isNamed: boolean;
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
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  return (
    <div onKeyDown={closeOnEscape} className="rounded-[12px] bg-ink/5 p-2.5">
      {props.isNamed && (
        <p className="px-1 pb-1 text-[13px] leading-[18px] [overflow-wrap:anywhere] text-ink-muted">
          {tone.receiver}
        </p>
      )}
      <textarea
        ref={fieldRef}
        aria-label={props.isNamed ? `Your tone to ${tone.receiver}` : "Your tone"}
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
  const [wasOpen, setWasOpen] = useState(false);
  const changeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (wasOpen && !isOpen) changeRef.current?.focus();
  }, [wasOpen, isOpen]);
  const open = () => {
    setWasOpen(true);
    setIsOpen(true);
  };
  if (isOpen) {
    const close = () => setIsOpen(false);
    return <ToneField tone={tone} isNamed={isNamed} onChange={onChange} onClose={close} />;
  }
  return (
    <div className="flex items-start gap-3 text-[14px] leading-[21px]">
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere] text-ink">
        {isNamed && <span className="text-ink-muted">{tone.receiver}: </span>}
        {tone.words}
      </p>
      <button ref={changeRef} type="button" className={QUIET} onClick={open}>
        Change
      </button>
      <button type="button" className={QUIET} onClick={() => void onChange(tone, "")}>
        Clear
      </button>
    </div>
  );
}

/** What the person told an agent about how they talk to someone. Nothing when they never did. */
export function KeptTone({
  revision = 0,
  ...question
}: ToneQuestion & {
  /** Changes when there can be something new, for details that stay open. */
  readonly revision?: number;
}) {
  const { tones, change } = useKeptTones(question, revision);
  if (tones.length === 0) return null;
  const { receivers } = question;
  return (
    <DetailsSection title="Your tone, as you told an agent">
      {tones.map((tone) => (
        <ToneRow
          key={`${tone.accountId} ${tone.receiver}`}
          tone={tone}
          isNamed={receivers.length > 1}
          onChange={change}
        />
      ))}
    </DetailsSection>
  );
}
