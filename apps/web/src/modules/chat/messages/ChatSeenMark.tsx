import { HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/react/hover-card";
import type { ReactNode } from "react";

import type { ChatSeenView } from "@airdust/contracts";

import { Icon } from "../../../ui/icons/icon.tsx";
import { IconTooltip } from "../../../ui/popups/icon-tooltip.tsx";
import { PeopleWithTimes } from "../people/PeopleWithTimes.tsx";

/** Names people with when they saw the message, as far as that is known. */
function listWithTimes(readers: ChatSeenView["by"]) {
  return readers.map(({ seenAt, ...person }) => ({ ...person, at: seenAt }));
}

function describeSeen({ by, others }: ChatSeenView, sentAt: string): string {
  const [reader] = by;
  if (reader !== undefined) {
    return reader.seenAt === undefined ? "Seen" : `Seen ${reader.seenAt}`;
  }
  return `Sent ${sentAt}, no sign yet from ${others[0]?.name ?? "anyone"}`;
}

function describeReaders({ by, others }: ChatSeenView): string {
  const seenBy = by.map(({ name, seenAt }) => (seenAt === undefined ? name : `${name} ${seenAt}`));
  const parts = [
    seenBy.length > 0 && `Seen by ${seenBy.join(", ")}`,
    others.length > 0 && `No sign yet from ${others.map(({ name }) => name).join(", ")}`,
  ];
  return parts.filter(Boolean).join(". ");
}

function GroupReaders({ seen, icon }: { readonly seen: ChatSeenView; readonly icon: ReactNode }) {
  return (
    <HoverCard delay={220} closeDelay={120}>
      <HoverCardTrigger render={<span className="inline-flex" />}>{icon}</HoverCardTrigger>
      <HoverCardContent
        side="bottom"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className="airdust-popover-enter airdust-raised z-40 flex max-h-[360px] w-[290px] flex-col gap-3 overflow-y-auto rounded-[14px] px-4 py-3.5 outline-none"
      >
        <PeopleWithTimes title="Seen" people={listWithTimes(seen.by)} />
        <PeopleWithTimes title="No sign yet" people={listWithTimes(seen.others)} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** Beside an own message: a check once it is sent, and an eye once somebody saw it. */
export function ChatSeenMark({
  seen,
  sentAt,
}: {
  readonly seen: ChatSeenView;
  readonly sentAt: string;
}) {
  const isSeen = seen.by.length > 0;
  const isGroup = seen.by.length + seen.others.length > 1;
  const sign = isSeen ? "eye" : "check";
  const label = isGroup ? describeReaders(seen) : describeSeen(seen, sentAt);
  const icon = (
    <span role="img" aria-label={label} className="flex h-[22px] items-center text-ink-muted">
      <Icon name={sign} size="small" />
    </span>
  );
  return (
    <span className="-my-px shrink-0 self-end">
      {isGroup ? (
        <GroupReaders seen={seen} icon={icon} />
      ) : (
        <IconTooltip label={label} side="right">
          {icon}
        </IconTooltip>
      )}
    </span>
  );
}
