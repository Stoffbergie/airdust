import type { Availability } from "@teamdust/contracts";
import { initialsFromLabel } from "@teamdust/shared/avatarMri";

type AvatarSize = 20 | 28 | 36;

const SIZE_CLASSES: Record<AvatarSize, string> = {
  20: "size-5 text-mono-20",
  28: "size-7 text-mono-28",
  36: "size-9 text-mono-36",
};

function tintForSeed(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % 10;
}

function presenceTone(availability: Availability): string | null {
  if (availability === "Available") return "bg-presence-available";
  if (availability === "Busy" || availability === "DoNotDisturb") return "bg-presence-busy";
  if (availability === "Away" || availability === "BeRightBack") return "bg-presence-away";
  return null;
}

/** Deterministic Maildust-style tinted monogram avatar with an optional quiet presence badge. */
export function SenderAvatar({
  label,
  seed,
  size,
  own = false,
  availability,
  ringSurface = "ground",
  className = "",
}: {
  readonly label: string;
  readonly seed?: string;
  readonly size: AvatarSize;
  readonly own?: boolean;
  readonly availability?: Availability | undefined;
  readonly ringSurface?: "ground" | "sidebar" | "open" | "soft" | "faint";
  readonly className?: string;
}) {
  const dot = availability ? presenceTone(availability) : null;
  let ringBg = "ring-ground";
  if (ringSurface === "sidebar") ringBg = "ring-sidebar";
  else if (ringSurface === "open") ringBg = "ring-open";
  else if (ringSurface === "soft") ringBg = "ring-soft";
  else if (ringSurface === "faint") ringBg = "ring-faint";

  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <span
        aria-hidden="true"
        data-tint={own ? "own" : String(tintForSeed(seed ?? label))}
        className={`sender-icon inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold ${SIZE_CLASSES[size]}`}
      >
        {initialsFromLabel(label)}
      </span>
      {dot !== null ? (
        <span
          aria-label={availability}
          className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ${ringBg} ${dot}`}
        />
      ) : null}
    </span>
  );
}
