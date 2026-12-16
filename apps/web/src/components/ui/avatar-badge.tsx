import { CalendarDays, FilePenLine, Hash } from "lucide-react";

import type { AvatarTint, InboxItemKind } from "../../lib/workspaceTypes.ts";

const TINT_CLASSES: Record<AvatarTint, string> = {
  a: "bg-[var(--av-a-bg)] text-[var(--av-a-fg)]",
  b: "bg-[var(--av-b-bg)] text-[var(--av-b-fg)]",
  c: "bg-[var(--av-c-bg)] text-[var(--av-c-fg)]",
  d: "bg-[var(--av-d-bg)] text-[var(--av-d-fg)]",
  e: "bg-[var(--av-e-bg)] text-[var(--av-e-fg)]",
};

interface AvatarBadgeProps {
  readonly kind?: InboxItemKind | undefined;
  readonly initials?: string | undefined;
  readonly tint?: AvatarTint | undefined;
  readonly size?: "sm" | "md" | undefined;
  readonly selected?: boolean | undefined;
}

export function AvatarBadge({
  kind = "mail",
  initials = "AK",
  tint = "a",
  size = "md",
  selected = false,
}: AvatarBadgeProps) {
  const sizeClass = size === "sm" ? "h-5 w-5 text-[9.5px]" : "h-7 w-7 text-[11px]";
  const iconSize = size === "sm" ? 11 : 13;

  if (kind === "mail") {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${sizeClass} ${TINT_CLASSES[tint]}`}
      >
        {initials}
      </span>
    );
  }

  const circleTone = selected
    ? "bg-[var(--sheet-canvas)] text-ink shadow-[inset_0_0_0_1px_var(--hairline-strong)]"
    : "bg-surface-sunk text-ink-secondary";

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${sizeClass} ${circleTone}`}
    >
      {kind === "channel" && <Hash size={iconSize} strokeWidth={2.2} aria-hidden="true" />}
      {kind === "calendar" && <CalendarDays size={iconSize} strokeWidth={2} aria-hidden="true" />}
      {kind === "agent" && <FilePenLine size={iconSize} strokeWidth={2} aria-hidden="true" />}
    </span>
  );
}
