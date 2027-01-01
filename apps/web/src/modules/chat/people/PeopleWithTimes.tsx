import type { ReactNode } from "react";

import type { ChatReactorsView } from "@airdust/contracts";

import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";

interface PersonWithTime extends Omit<ChatReactorsView["people"][number], "reactedAt"> {
  readonly at: string | undefined;
}

/** People under a title, each with a time when that is known. */
export function PeopleWithTimes(props: {
  readonly title: ReactNode;
  readonly people: ReadonlyArray<PersonWithTime>;
}) {
  if (props.people.length === 0) return null;
  return (
    <section>
      <h4 className="text-[12.5px] leading-[18px] font-medium text-ink-muted">{props.title}</h4>
      <ul className="mt-1">
        {props.people.map(({ id, name, initials, tint, avatarUrl, at }) => (
          <li key={id} className="flex min-h-9 items-center gap-2.5 text-[14px] leading-5">
            <AvatarBadge initials={initials} tint={tint} avatarUrl={avatarUrl} size="md" />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{name}</span>
            <span className="text-[12.5px] text-ink-muted tabular-nums">{at}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
