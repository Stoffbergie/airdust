import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { ChatAuthorCard } from "./ChatAuthorCard.tsx";

export function ChatAuthorFace({ msg }: { readonly msg: ChatEntry }) {
  const avatar = (
    <AvatarBadge initials={msg.initials} tint={msg.tint} avatarUrl={msg.avatarUrl} size="lg" />
  );
  return (
    <ChatAuthorCard
      msg={msg}
      plain={avatar}
      trigger={
        <button
          type="button"
          aria-label={msg.isSelf ? "About you" : `About ${msg.author}`}
          className="block cursor-pointer rounded-full transition-opacity hover:opacity-85"
        >
          {avatar}
        </button>
      }
    />
  );
}
