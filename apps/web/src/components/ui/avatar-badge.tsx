import { Avatar, AvatarFallback, AvatarImage } from "@ui-sdk/react/avatar";
import { CheckSquare, UserRound } from "lucide-react";

import { useSenderIconUrl } from "../../lib/senderIconCache.ts";
import type { AvatarTint, DirectMessageThread, InboxItemKind } from "../../lib/workspaceTypes.ts";
import { type AvatarApp, AvatarMarks } from "./avatar-marks.tsx";
import { SourceBrandIcon } from "./source-brand-icon.tsx";

const TINT_CLASSES: Record<AvatarTint, string> = {
  a: "bg-[var(--av-a-bg)] text-[var(--av-a-fg)]",
  b: "bg-[var(--av-b-bg)] text-[var(--av-b-fg)]",
  c: "bg-[var(--av-c-bg)] text-[var(--av-c-fg)]",
  d: "bg-[var(--av-d-bg)] text-[var(--av-d-fg)]",
  e: "bg-[var(--av-e-bg)] text-[var(--av-e-fg)]",
  f: "bg-[var(--av-f-bg)] text-[var(--av-f-fg)]",
  g: "bg-[var(--av-g-bg)] text-[var(--av-g-fg)]",
};

const UNKNOWN_CLASS = "bg-avatar-blank text-ink-secondary";

/** `fill` takes the size of what it stands in. */
type AvatarSize = "2xs" | "xs" | "reply" | "sm" | "md" | "lg" | "card" | "tile" | "xl" | "fill";

interface AvatarBadgeProps {
  readonly kind?: InboxItemKind | undefined;
  readonly initials?: string | undefined;
  readonly tint?: AvatarTint | undefined;
  readonly avatarUrl?: string | undefined;
  readonly senderEmail?: string | undefined;
  readonly app?: AvatarApp | undefined;
  readonly presence?: DirectMessageThread["presence"] | undefined;
  readonly calendarDay?: string | undefined;
  readonly calendarMonth?: string | undefined;
  readonly size?: AvatarSize | undefined;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  "2xs": "h-[15px] w-[15px] text-[7px]",
  xs: "h-[18px] w-[18px] text-[8px]",
  reply: "h-[22px] w-[22px] text-[9.5px]",
  sm: "h-6 w-6 text-[10px]",
  md: "h-7 w-7 text-[11px]",
  lg: "h-9 w-9 text-[12.5px]",
  card: "h-[42px] w-[42px] text-[13.5px]",
  tile: "h-[46px] w-[46px] text-[15px]",
  xl: "h-[104px] w-[104px] text-[34px]",
  fill: "h-full w-full text-[10px]",
};

const CALENDAR_PX: Record<AvatarSize, number> = {
  "2xs": 15,
  xs: 18,
  reply: 20,
  sm: 20,
  md: 28,
  lg: 32,
  card: 36,
  tile: 46,
  xl: 104,
  fill: 26,
};

const BLANK_PX: Record<AvatarSize, number> = {
  "2xs": 10,
  xs: 10,
  reply: 12,
  sm: 15,
  md: 15,
  lg: 15,
  card: 18,
  tile: 22,
  xl: 44,
  fill: 15,
};

/** A person in a circle: their picture, the icon of their company, or their initials. */
function PersonCircle(props: {
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl: string | undefined;
  readonly senderEmail: string | undefined;
  readonly size: keyof typeof SIZE_CLASSES;
}) {
  const { initials, tint, avatarUrl, size } = props;
  const domainIconUrl = useSenderIconUrl(avatarUrl === undefined ? props.senderEmail : undefined);
  if (domainIconUrl !== null && avatarUrl === undefined) {
    return (
      <span
        aria-hidden="true"
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-[2.5px] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)] ${SIZE_CLASSES[size]}`}
      >
        <img src={domainIconUrl} alt="" className="h-full w-full rounded-full object-contain" />
      </span>
    );
  }
  return (
    <Avatar
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.1)] ${SIZE_CLASSES[size]} ${initials.length > 0 ? TINT_CLASSES[tint] : UNKNOWN_CLASS}`}
    >
      {avatarUrl !== undefined && (
        <AvatarImage
          src={avatarUrl}
          alt=""
          className="h-full w-full object-cover object-[center_20%]"
        />
      )}
      <AvatarFallback className="inline-flex h-full w-full items-center justify-center">
        {initials.length > 0 ? (
          initials
        ) : (
          <UserRound size={BLANK_PX[size]} strokeWidth={size === "xl" ? 1.6 : 2.2} />
        )}
      </AvatarFallback>
    </Avatar>
  );
}

export function AvatarBadge({
  kind = "mail",
  initials = "AK",
  tint = "a",
  avatarUrl,
  senderEmail,
  app,
  presence,
  calendarDay = "15",
  calendarMonth,
  size = "md",
}: AvatarBadgeProps) {
  if (kind === "calendar") {
    return (
      <SourceBrandIcon
        kind="calendar"
        size={CALENDAR_PX[size]}
        dayNum={calendarDay}
        monthLabel={calendarMonth}
      />
    );
  }

  if (kind === "reminder") {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--av-c-bg)] text-[var(--av-c-fg)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.1)] ${SIZE_CLASSES[size]}`}
      >
        <CheckSquare size={size === "sm" ? 12 : 14} strokeWidth={2} aria-hidden="true" />
      </span>
    );
  }

  return (
    <AvatarMarks
      app={kind === "agent" ? "claude" : app}
      presence={presence}
      isLarge={size === "tile" || size === "xl"}
    >
      <PersonCircle
        initials={initials}
        tint={tint}
        avatarUrl={avatarUrl}
        senderEmail={senderEmail}
        size={size}
      />
    </AvatarMarks>
  );
}
