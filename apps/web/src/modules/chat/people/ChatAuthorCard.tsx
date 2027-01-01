import { type ReactElement, useContext } from "react";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { ChatPersonCard } from "./ChatPersonCard.tsx";
import { ChatPersonContext } from "./chatPersonContext.ts";

/** Opens the card of whoever wrote the message, or shows `plain` where there is none to open. */
export function ChatAuthorCard(props: {
  readonly msg: ChatEntry;
  readonly plain: ReactElement;
  readonly trigger: ReactElement;
}) {
  const { msg } = props;
  const { channelId } = useContext(ChatPersonContext);
  const personId = msg.authorId ?? msg.app?.id;
  if (personId === undefined || channelId.length === 0) return props.plain;
  return (
    <ChatPersonCard
      personId={personId}
      fallback={{
        name: msg.author,
        initials: msg.initials,
        tint: msg.tint,
        avatarUrl: msg.avatarUrl,
        role: msg.app?.label,
        email: msg.authorEmail,
        isSelf: msg.isSelf,
      }}
      trigger={props.trigger}
      opensDetailsOnClick={msg.authorId !== undefined}
    />
  );
}
