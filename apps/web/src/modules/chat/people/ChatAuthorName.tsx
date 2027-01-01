import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { ChatAuthorCard } from "./ChatAuthorCard.tsx";

export function ChatAuthorName({ msg }: { readonly msg: ChatEntry }) {
  const name = msg.isSelf ? "You" : msg.author;
  return (
    <ChatAuthorCard
      msg={msg}
      plain={<span className="truncate font-semibold text-ink">{name}</span>}
      trigger={
        <span tabIndex={-1} className="cursor-pointer truncate font-semibold text-ink">
          {name}
        </span>
      }
    />
  );
}
