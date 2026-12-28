import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Check, ChevronDown } from "lucide-react";
import { useState } from "react";

import type { MailReplyTargets } from "@airdust/contracts";
import type { MailAddress } from "@airdust/shared/mailAddresses";

import { COMPOSER_POPOVER } from "../lib/composerPopover.ts";
import { useDismissOnCover } from "../lib/dismissMenus.ts";
import { describePerson, listPeople, shortNames } from "../lib/replyPeople.ts";
import type { ReplyMode } from "../lib/savedDrafts.ts";
import type { ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";

const MAX_FACES = 3;

function Faces(props: {
  readonly people: ReadonlyArray<MailAddress>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
}) {
  return (
    <span className="inline-flex shrink-0">
      {props.people.slice(0, MAX_FACES).map((person, index) => {
        const { address } = person;
        const face = describePerson(person, props.contacts);
        return (
          <span
            key={address}
            className={`rounded-full bg-[var(--sheet-canvas)] p-px ${index === 0 ? "" : "-ml-3"}`}
          >
            <AvatarBadge
              size="sm"
              initials={face.initials}
              tint={face.tint}
              avatarUrl={face.avatarUrl}
              senderEmail={address}
            />
          </span>
        );
      })}
    </span>
  );
}

/** Chooses between everyone who got a mail and only the one it is from. */
export function ReplyRecipientMenu(props: {
  readonly label: string;
  readonly targets: MailReplyTargets;
  readonly replyMode: ReplyMode;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onChange: (mode: "all" | "single") => void;
}) {
  const { targets, contacts } = props;
  const [isOpen, setIsOpen] = useState(false);
  useDismissOnCover(isOpen, () => setIsOpen(false));
  const everyone = listPeople(targets.replyAllTo, targets.replyAllCc);
  const sender = listPeople(targets.reply);
  const choices = [
    { mode: "all", label: "Everyone", people: everyone },
    { mode: "single", label: `Just ${shortNames(sender).join(", ")}`, people: sender },
  ] as const;
  return (
    <Menu open={isOpen} onOpenChange={setIsOpen}>
      <MenuTrigger
        aria-label={`Who gets this reply: ${props.label}`}
        className="airdust-press inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-ink/6 px-2.5 font-semibold text-ink outline-none hover:bg-soft-strong data-[open]:bg-soft-strong"
      >
        {props.label}
        <ChevronDown size={13} strokeWidth={2.2} aria-hidden="true" />
      </MenuTrigger>
      <MenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className={`isolate w-[236px] p-[5px] ${COMPOSER_POPOVER}`}
      >
        <HoverGlide rows='[role^="menuitem"]' className="rounded-[9px] bg-soft" follows="focus" />
        <MenuRadioGroup
          value={props.replyMode}
          onValueChange={(mode) => props.onChange(mode === "single" ? "single" : "all")}
        >
          {choices.map((choice) => (
            <MenuRadioItem
              key={choice.mode}
              value={choice.mode}
              label={choice.label}
              closeOnSelect
              className="flex h-9 cursor-pointer items-center gap-2.5 rounded-[9px] px-1.5 text-[14px] font-medium text-ink outline-none"
            >
              <Faces people={choice.people} contacts={contacts} />
              <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              {choice.mode === props.replyMode && (
                <Check size={15} strokeWidth={2.2} className="mr-1 shrink-0" aria-hidden="true" />
              )}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
