import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { AtSign } from "lucide-react";

import { COMPOSER_POPOVER } from "../lib/composerPopover.ts";
import type { Mentions } from "../lib/useMentions.ts";
import { ComposerTool } from "./ComposerTool.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

function scrollToActive(row: HTMLElement | null): void {
  row?.scrollIntoView({ block: "nearest" });
}

/** Whoever can be named. The text box says which of them is active. */
function MentionList({ mentions }: { readonly mentions: Mentions }) {
  const { listId, people, activeIndex, onPoint, onChoose } = mentions;
  if (people.length === 0) {
    return <p className="px-2.5 py-2 text-[13.5px] text-ink-muted">Nobody to mention</p>;
  }
  return (
    <div id={listId} role="listbox" aria-label="People to mention">
      {people.map((person, index) => (
        <button
          key={person.id}
          ref={index === activeIndex ? scrollToActive : undefined}
          id={`${listId}-${String(index)}`}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          tabIndex={-1}
          title={person.name}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => onPoint(index)}
          onClick={() => onChoose(person)}
          className={`flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-[11px] text-left text-[14px] font-medium text-ink ${
            index === activeIndex ? "bg-soft" : ""
          }`}
        >
          <AvatarBadge
            size="sm"
            initials={person.initials}
            tint={person.tint}
            avatarUrl={person.avatarUrl}
            senderEmail={person.id.includes("@") ? person.id : undefined}
          />
          <span className="min-w-0 truncate">{person.name}</span>
        </button>
      ))}
    </div>
  );
}

/** The at sign, with the list of people a message can name. */
export function ComposerMentionTool({ mentions }: { readonly mentions: Mentions }) {
  const { isOpen, readPlace, onClose, onToggle } = mentions;
  return (
    <Popover open={isOpen} onOpenChange={(next) => (next ? undefined : onClose())}>
      <PopoverTrigger
        render={<ComposerTool label="Mention" icon={AtSign} isActive={isOpen} onClick={onToggle} />}
      />
      <PopoverContent
        anchor={{ getBoundingClientRect: readPlace }}
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        initialFocus="none"
        finalFocus="none"
        aria-label="Mention"
        className={`max-h-[236px] w-[236px] overflow-y-auto p-[5px] ${COMPOSER_POPOVER}`}
      >
        <MentionList mentions={mentions} />
      </PopoverContent>
    </Popover>
  );
}
