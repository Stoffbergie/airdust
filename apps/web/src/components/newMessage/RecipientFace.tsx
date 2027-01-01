import { emailOf, type Recipient } from "../../lib/newMessage/recipients.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { ChannelEmblem } from "../ui/channel-emblem.tsx";
import { Icon } from "../ui/icon.tsx";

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
        <Icon name="users" size="small" />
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
