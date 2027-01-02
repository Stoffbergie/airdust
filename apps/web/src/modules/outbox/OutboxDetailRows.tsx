import type { OutboxItemView } from "@airdust/contracts";
import { showAddress } from "@airdust/shared/mail/automaticMail";

import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { initialsOf } from "../people/initials.ts";

function RecipientsRow({ item }: { readonly item: OutboxItemView }) {
  const { people } = item;
  const fallbackTitle = item.kind === "event" ? "" : item.title;
  if (people.length === 0 && fallbackTitle.length === 0) return null;
  const single = people.length === 1 ? people[0] : undefined;
  return (
    <div className="flex items-start gap-3.5">
      <Icon name="users" className="mt-1 text-ink-muted" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {people.length === 0 ? (
          <span className="text-[14px] font-medium text-ink">{fallbackTitle}</span>
        ) : (
          people.map((person) => (
            <span
              key={person.address ?? person.name}
              title={person.address}
              className="inline-flex items-center gap-2 rounded-full bg-surface-selected py-0.5 pr-3 pl-0.5 text-[13.5px] font-medium text-ink"
            >
              <AvatarBadge
                initials={initialsOf(person.name)}
                tint="a"
                senderEmail={person.address}
                size="sm"
              />
              <span className="truncate">{person.name}</span>
            </span>
          ))
        )}
        {single?.address !== undefined && showAddress(single.address) !== single.name && (
          <span title={single.address} className="truncate text-[13px] text-ink-muted">
            {showAddress(single.address)}
          </span>
        )}
      </div>
    </div>
  );
}

function FilesRow({ fileNames }: { readonly fileNames: ReadonlyArray<string> }) {
  if (fileNames.length === 0) return null;
  return (
    <div className="flex items-start gap-3.5">
      <Icon name="paperclip" className="mt-1 text-ink-muted" />
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {fileNames.map((name) => (
          <span
            key={name}
            className="rounded-[8px] bg-soft px-2.5 py-1 text-[12.5px] font-medium text-ink-secondary"
          >
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}

function AnsweredRow({ answered }: Pick<OutboxItemView, "answered">) {
  if (answered === undefined) return null;
  return (
    <div className="flex items-start gap-3.5">
      <Icon name="reply" className="mt-0.5 text-ink-muted" />
      <p
        aria-label={`Replying to ${answered.author}`}
        className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-5 text-ink-muted"
      >
        <span className="font-semibold text-ink-secondary">{answered.author}</span> {answered.text}
      </p>
    </div>
  );
}

/** Who something in the Outbox goes to, which message it answers, and what goes with it. */
export function OutboxDetailRows({ item }: { readonly item: OutboxItemView }) {
  return (
    <>
      <RecipientsRow item={item} />
      <AnsweredRow answered={item.answered} />
      <FilesRow fileNames={item.fileNames} />
    </>
  );
}
