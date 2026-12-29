import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { AtSign } from "lucide-react";

import { COMPOSER_POPOVER } from "../lib/composerPopover.ts";
import { useDismissOnCover } from "../lib/dismissMenus.ts";
import type { Mentions } from "../lib/useMentions.ts";
import { ComposerTool } from "./ComposerTool.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";

function scrollToActive(row: HTMLElement | null): void {
  row?.scrollIntoView({ block: "nearest" });
}

function countNames(people: Mentions["people"]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { name } of people) {
    const key = name.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function MentionRow({
  mentions,
  index,
  isDuplicate,
}: {
  readonly mentions: Mentions;
  readonly index: number;
  readonly isDuplicate: boolean;
}) {
  const { listId, people, activeIndex, onPoint, onChoose } = mentions;
  const person = people[index];
  if (person === undefined) return null;
  const mailAddress = person.id.includes("@") ? person.id : undefined;
  const emailDetail = isDuplicate ? (mailAddress ?? person.email) : undefined;
  return (
    <button
      ref={index === activeIndex ? scrollToActive : undefined}
      id={`${listId}-${String(index)}`}
      type="button"
      role="option"
      aria-selected={index === activeIndex}
      tabIndex={-1}
      title={emailDetail === undefined ? person.name : `${person.name} (${emailDetail})`}
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => onPoint(index)}
      onClick={() => onChoose(person)}
      className="flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-[11px] py-1.5 text-left text-[14px] font-medium text-ink"
    >
      <AvatarBadge
        size="sm"
        initials={person.initials}
        tint={person.tint}
        avatarUrl={person.avatarUrl}
        senderEmail={mailAddress}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate leading-tight">{person.name}</span>
        {emailDetail !== undefined && (
          <span className="block truncate text-[12px] leading-tight font-normal text-ink-muted">
            {emailDetail}
          </span>
        )}
      </span>
    </button>
  );
}

/** Whoever can be named. The text box says which of them is active. */
function MentionList({ mentions }: { readonly mentions: Mentions }) {
  const { listId, people, hereCount } = mentions;
  if (people.length === 0) {
    return <p className="px-2.5 py-2 text-[13.5px] text-ink-muted">Nobody to mention</p>;
  }
  const nameCounts = countNames(people);
  const rows = people.map((person, index) => (
    <MentionRow
      key={person.id}
      mentions={mentions}
      index={index}
      isDuplicate={(nameCounts.get(person.name.trim().toLowerCase()) ?? 0) > 1}
    />
  ));
  const others = rows.slice(hereCount ?? rows.length);
  return (
    <div id={listId} role="listbox" aria-label="People to mention" className="relative isolate">
      <HoverGlide follows="active" className="rounded-[9px] bg-soft" />
      {rows.slice(0, hereCount)}
      {others.length > 0 && (
        <div role="group" aria-labelledby={`${listId}-others`}>
          <div
            id={`${listId}-others`}
            role="presentation"
            className="px-[11px] pt-2 pb-1 text-[12px] font-semibold text-ink-muted"
          >
            Not in this chat
          </div>
          {others}
        </div>
      )}
    </div>
  );
}

/** The at sign, with the list of people a message can name. */
export function ComposerMentionTool({ mentions }: { readonly mentions: Mentions }) {
  const { isOpen, readPlace, onClose, onToggle } = mentions;
  useDismissOnCover(isOpen, onClose);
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
