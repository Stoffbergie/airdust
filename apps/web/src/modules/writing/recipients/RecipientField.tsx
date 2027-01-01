import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@ui-sdk/react/autocomplete";
import { type KeyboardEvent, type ReactNode, type RefObject, useId, useRef, useState } from "react";

import { showAddress } from "@airdust/shared/mail/automaticMail";
import type { TypedRecipient } from "@airdust/shared/mail/mailAddresses";

import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import type { ContactSuggestionView } from "../../../workspace/workspaceTypes.ts";
import { COMPOSER_POPOVER } from "../editor/composerPopover.ts";
import {
  completeRecipient,
  findContacts,
  joinRecipients,
  keyRecipients,
  separatePastedRecipients,
  type ShownRecipients,
  splitRecipients,
} from "./recipientInput.ts";
import { RecipientPill, type RecipientSize } from "./RecipientPill.tsx";

function pasteSeparated(event: React.ClipboardEvent<HTMLInputElement>): void {
  const text = event.clipboardData.getData("text/plain");
  const separated = separatePastedRecipients(event.currentTarget, text);
  if (separated === undefined) return;
  event.preventDefault();
  document.execCommand("insertText", false, separated);
}

function SuggestedContacts(props: { readonly contacts: ReadonlyArray<ContactSuggestionView> }) {
  return (
    <AutocompleteContent
      align="start"
      sideOffset={6}
      collisionPadding={12}
      className={`w-[300px] p-[5px] ${COMPOSER_POPOVER}`}
    >
      <AutocompleteList className="relative isolate">
        <HoverGlide follows="active" className="rounded-[9px] bg-soft" />
        {props.contacts.map((contact) => (
          <AutocompleteItem
            key={contact.id}
            value={contact.id}
            label={contact.name}
            className="flex h-11 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 outline-none"
          >
            <AvatarBadge
              initials={contact.initials}
              tint={contact.tint}
              avatarUrl={contact.avatarUrl}
              senderEmail={contact.email}
            />
            <span className="min-w-0">
              <span className="block truncate text-[13.5px] font-medium text-ink">
                {contact.name}
              </span>
              <span title={contact.email} className="block truncate text-[12px] text-ink-muted">
                {showAddress(contact.email)}
              </span>
            </span>
          </AutocompleteItem>
        ))}
      </AutocompleteList>
    </AutocompleteContent>
  );
}

/** Where more people are typed, with the contacts that match under it. */
function RecipientInput(props: {
  readonly id: string;
  readonly label: string;
  readonly shown: ShownRecipients;
  readonly isTyping: boolean;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onType: (typed: string) => void;
  readonly onChoose: (contact: ContactSuggestionView) => void;
  readonly onRemoveLast: () => void;
  /** Called when what is typed is all there is of it. */
  readonly onFinish: () => void;
}) {
  const { shown, isTyping, onChoose, onFinish } = props;
  const [isListOpen, setIsListOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const matches = isTyping && isListOpen ? findContacts(props.contacts, shown) : [];
  const highlighted = matches.find(({ id }) => id === highlightedId) ?? matches[0];

  const isEmpty = shown.typed === "";
  const isName = highlighted !== undefined && !shown.typed.includes("@");
  /** What each key does here, or nothing when the list or the browser handles it. */
  const actions: Partial<Record<string, (() => void) | false>> = {
    Backspace: isEmpty && props.onRemoveLast,
    Enter: highlighted === undefined && onFinish,
    Escape: highlighted !== undefined && (() => setIsListOpen(false)),
    Tab: isName && (() => onChoose(highlighted)),
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const action = actions[event.key];
    const isPlain = !event.metaKey && !event.ctrlKey && !event.shiftKey;
    if (!action || !isPlain || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat) action();
  };
  return (
    <Autocomplete
      value={shown.typed}
      onValueChange={(next, details) => {
        const contact = matches.find(({ id }) => id === details.item?.value);
        if (contact === undefined) props.onType(next);
        else onChoose(contact);
      }}
      open={matches.length > 0}
      onOpenChange={setIsListOpen}
      onHighlight={setHighlightedId}
      filter={false}
      autoHighlight
    >
      <AutocompleteInput
        id={props.id}
        ref={props.inputRef}
        aria-label={`${props.label} recipients`}
        autoComplete="off"
        spellCheck={false}
        onKeyDown={handleKeyDown}
        onPaste={pasteSeparated}
        onBlur={onFinish}
        className={`h-8 min-w-[90px] flex-1 border-0 bg-transparent text-[14px] outline-none focus-visible:outline-none ${
          isTyping ? "text-ink" : "text-danger"
        }`}
      />
      <SuggestedContacts contacts={matches} />
    </Autocomplete>
  );
}

const LABEL_CLASSES = { sm: "w-[58px]", lg: "min-w-[26px] pr-1.5 pl-1" };

/** One To, Cc or Bcc line: the people on it, and a place to type more that completes contacts. */
export function RecipientField(props: {
  readonly label: string;
  /** The people as one list with commas, together with what is being typed after them. */
  readonly value: string;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  /** From `findNamesakes`, over all lines of the mail. */
  readonly namesakes: ReadonlySet<string>;
  readonly onChange: (value: string) => void;
  readonly inputRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly className: string;
  readonly size?: RecipientSize | undefined;
  /** Leaves out the label once somebody is on the line. */
  readonly isLabelBrief?: boolean | undefined;
  /** Shown at the end of the line. */
  readonly children?: ReactNode;
}) {
  const { label, contacts, onChange, size = "sm" } = props;
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = props.inputRef ?? ownRef;
  const inputId = useId();
  const [isTyping, setIsTyping] = useState(false);
  const shown = splitRecipients(props.value, isTyping);
  const { chosen, typed } = shown;

  const without = (recipient: TypedRecipient | undefined) =>
    chosen.filter((entry) => entry !== recipient);
  const remove = (recipient: TypedRecipient | undefined) => {
    onChange(joinRecipients({ chosen: without(recipient), typed }));
    inputRef.current?.focus();
  };
  const correct = (recipient: TypedRecipient) => {
    const started = typed.trim() === "" ? "" : `${typed}, `;
    setIsTyping(true);
    onChange(joinRecipients({ chosen: without(recipient), typed: `${started}${recipient.raw}` }));
    inputRef.current?.focus();
  };

  return (
    <div className={`flex min-w-0 items-start gap-3 text-[13px] ${props.className}`}>
      <label htmlFor={inputId} className="flex min-w-0 flex-1 cursor-text items-start">
        {(props.isLabelBrief !== true || chosen.length === 0) && (
          <span
            className={`flex shrink-0 items-center text-ink-muted ${LABEL_CLASSES[size]} ${size === "lg" ? "h-9 text-[14px]" : "h-8"}`}
          >
            {label}
          </span>
        )}
        <span
          className={`flex max-h-[104px] min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-y-auto ${size === "lg" ? "min-h-9" : ""}`}
        >
          {keyRecipients(chosen).map(({ key, recipient }) => (
            <RecipientPill
              key={key}
              recipient={recipient}
              size={size}
              contacts={contacts}
              namesakes={props.namesakes}
              onRemove={() => remove(recipient)}
              onCorrect={() => correct(recipient)}
            />
          ))}
          <RecipientInput
            id={inputId}
            label={label}
            shown={shown}
            isTyping={isTyping}
            contacts={contacts}
            inputRef={inputRef}
            onType={(next) => {
              setIsTyping(next.trim() !== "");
              onChange(joinRecipients({ chosen, typed: next }));
            }}
            onChoose={(contact) => {
              setIsTyping(false);
              onChange(completeRecipient(joinRecipients(shown), contact));
            }}
            onRemoveLast={() => remove(chosen.at(-1))}
            onFinish={() => setIsTyping(false)}
          />
        </span>
      </label>
      {props.children}
    </div>
  );
}
