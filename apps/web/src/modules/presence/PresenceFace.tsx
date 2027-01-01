import type { OwnPresenceAccount, OwnPresenceView } from "@airdust/contracts";

import { AvatarBadge } from "../../ui/icons/avatar-badge.tsx";
import { PresenceDot } from "./PresenceDot.tsx";

/**
 * The owner's picture with how they look to others in the corner: the emoji of their status, or a
 * dot. `--face-ground` on a parent is the colour behind it, which the dot stands free on.
 */
export function PresenceFace(props: {
  readonly face: OwnPresenceView["face"];
  readonly emoji: string | undefined;
  readonly shows: OwnPresenceAccount["shows"];
}) {
  const { initials, tint, avatarUrl } = props.face;
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0">
      <AvatarBadge size="reply" initials={initials} tint={tint} avatarUrl={avatarUrl} />
      {props.emoji === undefined ? (
        <span className="absolute -right-0.5 -bottom-0.5 flex rounded-full bg-[var(--face-ground)] ring-2 ring-[var(--face-ground)]">
          <PresenceDot shows={props.shows} />
        </span>
      ) : (
        <span className="absolute -right-1 -bottom-1 text-[12px] leading-none">{props.emoji}</span>
      )}
    </span>
  );
}
