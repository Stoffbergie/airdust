import {
  Calendar,
  CheckSquare,
  FileText,
  Inbox,
  Mail,
  MessageSquare,
  Sparkles,
  SquarePen,
} from "lucide-react";

import type { PaletteUtilityEntry } from "../lib/paletteActions.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

interface PaletteItemIconProps {
  readonly kind: string;
  readonly utilityKind?: PaletteUtilityEntry["iconKind"] | undefined;
  readonly initials?: string | undefined;
  readonly tint?: "a" | "b" | "c" | "d" | "e" | "f" | "g" | undefined;
  readonly avatarUrl?: string | undefined;
  readonly senderEmail?: string | undefined;
  readonly channelId?: string | undefined;
}

function renderUtilityGlyph(iconKind: PaletteUtilityEntry["iconKind"]) {
  if (iconKind === "calendar") return <Calendar size={14} />;
  if (iconKind === "inbox") return <Inbox size={14} />;
  if (iconKind === "chats") return <MessageSquare size={14} />;
  if (iconKind === "notes") return <FileText size={14} />;
  if (iconKind === "reminders") return <CheckSquare size={14} />;
  if (iconKind === "agents") return <Sparkles size={14} />;
  return <SquarePen size={14} />;
}

/** Accurate type-specific icon for Quick Search hits and utility jump commands. */
export function PaletteItemIcon(props: PaletteItemIconProps) {
  if (props.utilityKind !== undefined) {
    return (
      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-surface-subtle text-ink-secondary">
        {renderUtilityGlyph(props.utilityKind)}
      </span>
    );
  }
  if (props.kind === "calendar" || props.kind === "note" || props.kind === "reminder") {
    let icon = <FileText size={13.5} />;
    if (props.kind === "calendar") icon = <Calendar size={13.5} />;
    else if (props.kind === "reminder") icon = <CheckSquare size={13.5} />;
    return (
      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-surface-subtle text-ink-secondary">
        {icon}
      </span>
    );
  }
  if (props.kind === "channel") {
    return <ChannelEmblem channelId={props.channelId ?? "chat"} size="sm" />;
  }
  if (
    props.initials !== undefined ||
    props.avatarUrl !== undefined ||
    props.senderEmail !== undefined
  ) {
    return (
      <AvatarBadge
        kind="mail"
        initials={props.initials}
        tint={props.tint}
        avatarUrl={props.avatarUrl}
        senderEmail={props.senderEmail}
        size="sm"
      />
    );
  }
  return (
    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-surface-subtle text-ink-secondary">
      <Mail size={13.5} />
    </span>
  );
}
