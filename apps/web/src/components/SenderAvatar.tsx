import { HashIcon, UsersIcon, VideoIcon } from "lucide-react";

import type { Availability } from "@teamdust/contracts";
import { initialsFromLabel } from "@teamdust/shared/avatarMri";

import { presenceDotClass, presenceLabel } from "../lib/presence.ts";

type AvatarSize = 20 | 28 | 32 | 36;

const SIZE_CLASSES: Record<AvatarSize, string> = {
  20: "size-5 text-mono-20",
  28: "size-7 text-mono-28",
  32: "size-8 text-mono-32",
  36: "size-9 text-mono-36",
};

const RING_CLASSES = {
  ground: "ring-ground",
  open: "ring-open",
} as const;

function tintForSeed(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % 10;
}

/** A person: round tinted monogram, with a presence dot cut into the surface it sits on. */
export function SenderAvatar({
  label,
  seed,
  size,
  own = false,
  availability,
  surface = "ground",
  className = "",
}: {
  readonly label: string;
  readonly seed?: string;
  readonly size: AvatarSize;
  readonly own?: boolean;
  readonly availability?: Availability | undefined;
  readonly surface?: keyof typeof RING_CLASSES;
  readonly className?: string;
}) {
  const dot = availability ? presenceDotClass(availability) : null;

  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <span
        aria-hidden="true"
        data-tint={own ? "own" : String(tintForSeed(seed ?? label))}
        className={`sender-icon inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold select-none ${SIZE_CLASSES[size]}`}
      >
        {initialsFromLabel(label)}
      </span>
      {dot !== null && availability !== undefined ? (
        <span
          role="img"
          aria-label={presenceLabel(availability)}
          className={`absolute -right-px -bottom-px size-2 rounded-full ring-2 ${RING_CLASSES[surface]} ${dot}`}
        />
      ) : null}
    </span>
  );
}

const SPACE_ICONS = {
  group: UsersIcon,
  meeting: VideoIcon,
  channel: HashIcon,
} as const;

/**
 * A shared space (group chat, meeting chat, channel): a rounded square, so it never reads as a
 * person.
 */
export function SpaceAvatar({
  kind,
  size,
  className = "",
}: {
  readonly kind: keyof typeof SPACE_ICONS;
  readonly size: 28 | 32;
  readonly className?: string;
}) {
  const Glyph = SPACE_ICONS[kind];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-row bg-chip text-icon ${
        size === 32 ? "size-8" : "size-7"
      } ${className}`}
    >
      <Glyph size={size === 32 ? 15 : 14} strokeWidth={2.2} />
    </span>
  );
}
