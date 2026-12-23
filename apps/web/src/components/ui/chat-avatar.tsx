import { UsersRound } from "lucide-react";

import type { ChatChannel, DirectMessageThread } from "../../lib/workspaceTypes.ts";
import { AvatarBadge } from "./avatar-badge.tsx";
import { AvatarMarks } from "./avatar-marks.tsx";
import { ChannelEmblem } from "./channel-emblem.tsx";

/** The person, group or channel a conversation is with, marked with the app it is in. */
export function ChatAvatar(props: {
  readonly chat: ChatChannel | DirectMessageThread;
  readonly size?: "sm" | "md";
}) {
  const { chat, size = "md" } = props;
  if (!("isGroup" in chat)) return <ChannelEmblem app={chat.source} size={size} />;
  if (chat.isGroup) {
    return (
      <AvatarMarks app={chat.source}>
        <span
          className={`inline-flex shrink-0 items-center justify-center rounded-full bg-surface-selected text-ink-secondary ${
            size === "sm" ? "h-6 w-6" : "h-7 w-7"
          }`}
        >
          <UsersRound size={size === "sm" ? 13 : 15} strokeWidth={2.2} aria-hidden="true" />
        </span>
      </AvatarMarks>
    );
  }
  return (
    <AvatarBadge
      initials={chat.initials}
      tint={chat.tint}
      avatarUrl={chat.avatarUrl}
      app={chat.source}
      presence={chat.presence}
      size={size}
    />
  );
}
