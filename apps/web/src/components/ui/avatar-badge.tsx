import { Avatar, AvatarFallback, AvatarImage } from "@ui-sdk/react/avatar";
import { CheckSquare } from "lucide-react";

import { useSenderIconUrl } from "../../lib/senderIconCache.ts";
import type { AvatarTint, InboxItemKind } from "../../lib/workspaceTypes.ts";
import { ChannelEmblem } from "./channel-emblem.tsx";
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

interface AvatarBadgeProps {
  readonly kind?: InboxItemKind | undefined;
  readonly initials?: string | undefined;
  readonly tint?: AvatarTint | undefined;
  readonly avatarUrl?: string | undefined;
  readonly senderEmail?: string | undefined;
  readonly channelId?: string | undefined;
  readonly calendarDay?: string | undefined;
  readonly calendarMonth?: string | undefined;
  readonly size?: "sm" | "md" | "lg" | undefined;
}

const SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "h-6 w-6 text-[10px]",
  md: "h-7 w-7 text-[11px]",
  lg: "h-9 w-9 text-[12.5px]",
};

const CALENDAR_PX: Record<"sm" | "md" | "lg", number> = {
  sm: 20,
  md: 28,
  lg: 32,
};

export function AvatarBadge({
  kind = "mail",
  initials = "AK",
  tint = "a",
  avatarUrl,
  senderEmail,
  channelId,
  calendarDay = "15",
  calendarMonth,
  size = "md",
}: AvatarBadgeProps) {
  const domainIconUrl = useSenderIconUrl(avatarUrl === undefined ? senderEmail : undefined);

  if (kind === "channel") {
    return (
      <ChannelEmblem channelId={channelId ?? "product-launch"} size={size === "sm" ? "sm" : "md"} />
    );
  }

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

  const circle =
    domainIconUrl !== null && avatarUrl === undefined ? (
      <span
        aria-hidden="true"
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-[2.5px] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)] ${SIZE_CLASSES[size]}`}
      >
        <img src={domainIconUrl} alt="" className="h-full w-full rounded-full object-contain" />
      </span>
    ) : (
      <Avatar
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.1)] ${SIZE_CLASSES[size]} ${TINT_CLASSES[tint]}`}
      >
        {avatarUrl !== undefined && (
          <AvatarImage
            src={avatarUrl}
            alt=""
            className="h-full w-full object-cover object-[center_20%]"
          />
        )}
        <AvatarFallback className="inline-flex h-full w-full items-center justify-center">
          {initials}
        </AvatarFallback>
      </Avatar>
    );

  if (kind === "agent") {
    return (
      <span className="relative inline-flex shrink-0">
        {circle}
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -bottom-0.5 inline-flex h-[13px] w-[13px] items-center justify-center rounded-full border border-[var(--sheet-list)] bg-[var(--sheet-canvas)] shadow-xs"
        >
          <SourceBrandIcon kind="claude" size={8} />
        </span>
      </span>
    );
  }

  return circle;
}
