import { type ReactNode, type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  completeRecipient,
  currentRecipientQuery,
  separatePastedRecipients,
} from "../lib/recipientInput.ts";
import type { ContactSuggestionView } from "../lib/workspaceTypes.ts";

const MAX_SUGGESTIONS = 4;
const COMPLETE_ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;

function findContacts(
  contacts: ReadonlyArray<ContactSuggestionView>,
  query: string,
): ReadonlyArray<ContactSuggestionView> {
  if (query.length === 0 || COMPLETE_ADDRESS_RE.test(query)) return [];
  return contacts
    .filter(
      (contact) =>
        contact.name.toLowerCase().includes(query) || contact.email.toLowerCase().includes(query),
    )
    .slice(0, MAX_SUGGESTIONS);
}

function pasteSeparated(event: React.ClipboardEvent<HTMLInputElement>): void {
  const text = event.clipboardData.getData("text/plain");
  const separated = separatePastedRecipients(event.currentTarget, text);
  if (separated === undefined) return;
  event.preventDefault();
  document.execCommand("insertText", false, separated);
}

/** One To, Cc or Bcc line that completes the recipient being typed. */
export function ComposeRecipientRow(props: {
  readonly label: string;
  readonly value: string;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onChange: (next: string) => void;
  readonly inputRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly children?: ReactNode;
}) {
  const [showList, setShowList] = useState(false);
  const [chosenEmail, setChosenEmail] = useState<string>();
  const [movedCursor, setCursor] = useState<number>();
  const cursor = movedCursor ?? props.value.length;
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = props.inputRef ?? ownRef;
  const query = currentRecipientQuery(props.value, cursor);
  const matches = showList ? findContacts(props.contacts, query) : [];
  const chosenIdx = matches.findIndex((contact) => contact.email === chosenEmail);
  const activeIdx = Math.max(0, chosenIdx);

  const choose = (contact: ContactSuggestionView | undefined) => {
    if (contact === undefined) return;
    const completed = completeRecipient(props.value, cursor, contact);
    flushSync(() => props.onChange(completed.value));
    inputRef.current?.setSelectionRange(completed.cursor, completed.cursor);
    setShowList(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (matches.length === 0 || event.metaKey || event.ctrlKey) return;
    const completesName = event.key === "Tab" && !event.shiftKey && !query.includes("@");
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setChosenEmail(matches[(activeIdx + 1) % matches.length]?.email);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setChosenEmail(matches[(activeIdx - 1 + matches.length) % matches.length]?.email);
    } else if (event.key === "Enter" || completesName) {
      event.preventDefault();
      choose(matches[activeIdx]);
    } else if (event.key === "Escape") {
      event.stopPropagation();
      setShowList(false);
    }
  };

  return (
    <div className="relative">
      <div className="flex h-[40px] items-center gap-3 border-b border-hairline px-5 text-[13px]">
        <span className="w-12 shrink-0 text-ink-muted">{props.label}</span>
        <input
          ref={inputRef}
          type="text"
          aria-label={`${props.label} recipients`}
          value={props.value}
          onFocus={() => setShowList(true)}
          onBlur={() => setShowList(false)}
          onSelect={(e) => {
            const next = e.currentTarget.selectionStart ?? props.value.length;
            if (next !== cursor) setChosenEmail(undefined);
            setCursor(next);
          }}
          onChange={(e) => {
            props.onChange(e.target.value);
            setCursor(e.target.selectionStart ?? e.target.value.length);
            setShowList(true);
            setChosenEmail(undefined);
          }}
          onKeyDown={handleKeyDown}
          onPaste={pasteSeparated}
          placeholder="Recipient name or email..."
          className="min-w-0 flex-1 border-0 bg-transparent text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
        {props.children}
      </div>
      {matches.length > 0 && (
        <div className="absolute right-5 left-[72px] z-20 mt-1 overflow-hidden rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] shadow-[var(--shadow-popover)]">
          {matches.map((contact, idx) => (
            <button
              key={contact.id}
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(contact);
              }}
              className={`flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-[12.5px] ${
                idx === activeIdx ? "bg-surface-selected" : "hover:bg-surface-hover"
              }`}
            >
              <span className="font-medium text-ink">{contact.name}</span>
              <span className="text-ink-muted">{contact.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
