import { X } from "lucide-react";

import { showAddress } from "@airdust/shared/automaticMail";
import type { TypedRecipient } from "@airdust/shared/mailAddresses";

import { describePerson } from "../lib/replyPeople.ts";
import type { ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

/** The size of the people on a line: in the box of a reply, or on the page of a new message. */
export type RecipientSize = "sm" | "lg";

const PILLS = {
  sm: "my-[3px] inline-flex h-[26px] max-w-full items-center rounded-full text-[13px]",
  lg: "my-px inline-flex h-[34px] max-w-full items-center rounded-full pr-1 text-[13.5px]",
};

/** Somebody who gets the mail, or something typed that is not an address yet. */
export function RecipientPill(props: {
  readonly recipient: TypedRecipient;
  readonly size: RecipientSize;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  /** Those who share their name with somebody else on the mail, and are shown by address. */
  readonly namesakes: ReadonlySet<string>;
  readonly onRemove: () => void;
  readonly onCorrect: () => void;
}) {
  const { raw, person } = props.recipient;
  const face = describePerson(person ?? { name: raw, address: "" }, props.contacts);
  const address = person?.address ?? "";
  const name = props.namesakes.has(address.toLowerCase()) ? showAddress(address) : face.name;
  return (
    <span
      title={person === undefined ? "This is not an email address" : person.address}
      className={`${PILLS[props.size]} ${person === undefined ? "bg-danger-soft pl-2.5 text-danger" : "bg-ink/7 pl-1 text-ink"}`}
    >
      {person === undefined ? (
        <button
          type="button"
          aria-label={`Correct ${name}`}
          onClick={props.onCorrect}
          className="min-w-0 cursor-text truncate font-medium"
        >
          {name}
        </button>
      ) : (
        <>
          <AvatarBadge
            size={props.size === "lg" ? "sm" : "xs"}
            initials={face.initials}
            tint={face.tint}
            avatarUrl={face.avatarUrl}
            senderEmail={person.address}
          />
          <span className="ml-1.5 min-w-0 truncate font-medium">{name}</span>
        </>
      )}
      <button
        type="button"
        aria-label={`Remove ${name}`}
        onClick={props.onRemove}
        className="airdust-press mr-0.5 ml-0.5 inline-flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-full opacity-70 hover:bg-ink/9 hover:opacity-100"
      >
        <X size={12} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </span>
  );
}
