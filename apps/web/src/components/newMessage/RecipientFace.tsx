import { Users } from "lucide-react";

import { emailOf, type Recipient } from "../../lib/newMessage/recipients.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { ChannelEmblem } from "../ui/channel-emblem.tsx";

/** The face of a person, or a mark for a group chat or a channel. */
export function RecipientFace({ recipient }: { readonly recipient: Recipient }) {
  const { kind, initials, tint, avatarUrl } = recipient;
  if (kind === "channel") return <ChannelEmblem size="sm" />;
  if (kind === "group") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-avatar-blank text-ink-secondary"
      >
        <Users size={13} strokeWidth={2.2} />
      </span>
    );
  }
  return (
    <AvatarBadge
      size="sm"
      initials={initials}
      tint={tint}
      avatarUrl={avatarUrl}
      senderEmail={emailOf(recipient)}
    />
  );
}
