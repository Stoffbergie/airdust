import { type KeyboardEvent, type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { NewMessageHints } from "@airdust/contracts";

import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { ContactSuggestionView } from "../../../workspace/workspaceTypes.ts";
import type { SavedEmail } from "../drafts/savedDrafts.ts";
import { RecipientField } from "../recipients/RecipientField.tsx";
import { findNamesakes } from "../recipients/recipientInput.ts";

/** What a mail has on top of its text: people who get a copy, and what it is about. */
export function MailLines(props: {
  readonly email: SavedEmail;
  readonly going: NewMessageHints["going"];
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly subjectRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (patch: Partial<SavedEmail>) => void;
  readonly onOpenGoing: (going: NonNullable<NewMessageHints["going"]>) => void;
  /** Goes on with the text. */
  readonly onLeave: () => void;
}) {
  const { email, going, contacts, onChange } = props;
  const copyRef = useRef<HTMLInputElement>(null);
  const [isCopyAsked, setIsCopyAsked] = useState(email.cc !== "" || email.bcc !== "");
  const namesakes = findNamesakes([email.target, email.cc, email.bcc], contacts);
  const lineProps = { size: "lg", contacts, namesakes, className: "flex-1" } as const;
  const leaveOnEnter = (event: KeyboardEvent) => {
    const isPlain = !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing;
    if (event.key !== "Enter" || !isPlain) return;
    event.preventDefault();
    props.onLeave();
  };
  return (
    <div className="px-4 pt-2">
      {isCopyAsked && (
        <div className="flex flex-col gap-x-4 @md:flex-row">
          <RecipientField
            {...lineProps}
            label="Cc"
            value={email.cc}
            inputRef={copyRef}
            onChange={(cc) => onChange({ cc })}
          />
          <RecipientField
            {...lineProps}
            label="Bcc"
            value={email.bcc}
            onChange={(bcc) => onChange({ bcc })}
          />
        </div>
      )}
      <div className="flex items-center gap-2">
        <input
          ref={props.subjectRef}
          type="text"
          aria-label="Subject"
          placeholder="Subject"
          value={email.subject}
          onChange={(event) => onChange({ subject: event.target.value })}
          onKeyDown={leaveOnEnter}
          className="h-9 min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] font-semibold text-ink outline-none placeholder:font-normal placeholder:text-ink-muted focus-visible:outline-none"
        />
        {!isCopyAsked && (
          <button
            type="button"
            aria-label="Add Cc or Bcc"
            onClick={() => {
              flushSync(() => setIsCopyAsked(true));
              copyRef.current?.focus();
            }}
            className="airdust-press h-8 shrink-0 cursor-pointer rounded-[8px] px-2 text-[13.5px] text-ink-muted hover:bg-soft hover:text-ink"
          >
            Cc Bcc
          </button>
        )}
      </div>
      {going !== undefined && (
        <div className="flex min-w-0 items-center gap-2 py-1 text-[13.5px]">
          <span className="shrink-0 text-ink-muted">Already going</span>
          <button
            type="button"
            onClick={() => props.onOpenGoing(going)}
            className="airdust-press inline-flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-[10px] bg-soft px-2.5 font-medium text-ink hover:bg-soft-strong"
          >
            <SourceBrandIcon kind="mail" size={16} />
            <span className="truncate">{going.title}</span>
          </button>
        </div>
      )}
    </div>
  );
}
