import { HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { Check, Eye } from "lucide-react";
import type { ReactNode } from "react";

import type { ChatSeenView } from "@airdust/contracts";

import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

type Reader = ChatSeenView["by"][number];

function ReaderList(props: { readonly title: string; readonly readers: ReadonlyArray<Reader> }) {
  if (props.readers.length === 0) return null;
  return (
    <section>
      <h4 className="text-[12.5px] leading-[18px] font-medium text-ink-muted">{props.title}</h4>
      <ul className="mt-1">
        {props.readers.map(({ id, name, initials, tint, avatarUrl, seenAt }) => (
          <li key={id} className="flex min-h-9 items-center gap-2.5 text-[14px] leading-5">
            <AvatarBadge initials={initials} tint={tint} avatarUrl={avatarUrl} size="md" />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{name}</span>
            <span className="text-[12.5px] text-ink-muted tabular-nums">{seenAt}</span>
          </li>
        ))}
      </ul>
    </section>
  );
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
        <ReaderList title="Seen" readers={seen.by} />
        <ReaderList title="No sign yet" readers={seen.others} />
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
  const Icon = isSeen ? Eye : Check;
  const label = isGroup ? describeReaders(seen) : describeSeen(seen, sentAt);
  const icon = (
    <span role="img" aria-label={label} className="flex h-[22px] items-center text-ink-muted">
      <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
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
