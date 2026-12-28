import { MessageCircle, Users } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { MailContact, NewMessageHints } from "@airdust/contracts";

import { listChosen } from "../lib/newMessageHints.ts";
import { addRecipient, findNamesakes } from "../lib/recipientInput.ts";
import { describePerson } from "../lib/replyPeople.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import type { ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { RecipientField } from "./RecipientField.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { FieldRow } from "./ui/field-row.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

const MAX_FACES = 5;

/** A few likely people, to add with one click. */
function LikelyPeople(props: {
  readonly people: ReadonlyArray<MailContact>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onAdd: (person: MailContact) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1.5 pt-1 @max-[560px]:hidden">
      {props.people.map((person) => {
        const { name, email } = person;
        const face = describePerson({ name, address: email }, props.contacts);
        const label = face.name === email ? email : `${face.name} (${email})`;
        return (
          <button
            key={email}
            type="button"
            title={label}
            aria-label={`Add ${label}`}
            onClick={() => props.onAdd(person)}
            className="airdust-press cursor-pointer rounded-full transition-opacity hover:opacity-85 focus-visible:ring-2 focus-visible:ring-accent"
          >
            <AvatarBadge
              initials={face.initials}
              tint={face.tint}
              avatarUrl={face.avatarUrl}
              senderEmail={email}
            />
          </button>
        );
      })}
    </div>
  );
}

interface NewMessageFieldsProps {
  readonly email: SavedEmail;
  readonly hints: NewMessageHints;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly targetRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (patch: Partial<SavedEmail>) => void;
  readonly onOpenGoing: (going: NonNullable<NewMessageHints["going"]>) => void;
}

function PeopleRows(props: NewMessageFieldsProps) {
  const { email, contacts, targetRef, onChange } = props;
  const copyRef = useRef<HTMLInputElement>(null);
  const [isCopyAsked, setIsCopyAsked] = useState(false);
  const isCopyShown = isCopyAsked || email.cc !== "" || email.bcc !== "";
  if (isCopyShown && !isCopyAsked) setIsCopyAsked(true);
  const chosen = new Set(listChosen(email));
  const likely = props.hints.people.filter((person) => !chosen.has(person.email.toLowerCase()));
  const namesakes = findNamesakes([email.target, email.cc, email.bcc], contacts);
  const lineProps = { size: "lg", contacts, namesakes, className: "min-h-9 flex-1" } as const;
  return (
    <>
      <FieldRow icon={<Users size={18} strokeWidth={1.7} />}>
        <RecipientField
          {...lineProps}
          label="To"
          isLabelBrief
          value={email.target}
          inputRef={targetRef}
          onChange={(target) => onChange({ target })}
        >
          <LikelyPeople
            people={likely.slice(0, MAX_FACES)}
            contacts={contacts}
            onAdd={(person) => {
              onChange({ target: addRecipient(email.target, person) });
              targetRef.current?.focus();
            }}
          />
          {!isCopyShown && (
            <button
              type="button"
              aria-label="Add Cc or Bcc"
              onClick={() => {
                flushSync(() => setIsCopyAsked(true));
                copyRef.current?.focus();
              }}
              className="airdust-press h-9 shrink-0 cursor-pointer rounded-[10px] px-2 text-[14px] text-ink-muted hover:bg-soft hover:text-ink"
            >
              Cc Bcc
            </button>
          )}
        </RecipientField>
      </FieldRow>
      {isCopyShown && (
        <div className="flex flex-col gap-x-4 gap-y-2 pl-[34px] @md:flex-row">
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
    </>
  );
}

/** Who gets a new mail, with the conversation it may belong to. */
export function NewMessageFields(props: NewMessageFieldsProps) {
  const { going } = props.hints;
  return (
    <>
      {going !== undefined && (
        <FieldRow icon={<MessageCircle size={18} strokeWidth={1.7} />}>
          <span className="shrink-0 pl-1 text-[14px] text-ink-muted">Already going</span>
          <button
            type="button"
            onClick={() => props.onOpenGoing(going)}
            className="airdust-press ml-1 inline-flex h-9 min-w-0 cursor-pointer items-center gap-2 rounded-[10px] bg-soft px-[13px] text-[14px] font-medium text-ink hover:bg-soft-strong"
          >
            <SourceBrandIcon kind="mail" size={18} />
            <span className="truncate">{going.title}</span>
          </button>
        </FieldRow>
      )}
      <PeopleRows {...props} />
    </>
  );
}
