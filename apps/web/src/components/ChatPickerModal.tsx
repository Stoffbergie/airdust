import { useState } from "react";

import type { ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

/** Quick picker modal opened from Chats "New message" to jump into a DM or channel composer. */
export function ChatPickerModal(props: {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly onPick: (id: string) => void;
  readonly onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const matchedDms = props.directMessages.filter((dm) => dm.name.toLowerCase().includes(q));
  const matchedChs = props.channels.filter(
    (ch) => ch.name.toLowerCase().includes(q) || ch.workspaceName.toLowerCase().includes(q),
  );

  return (
    <OverlayShell
      onClose={props.onClose}
      title="New chat message"
      align="top"
      widthClass="w-[460px]"
    >
      <div className="border-b border-hairline px-4 py-3">
        <div className="text-[13.5px] font-semibold text-ink">New chat message</div>
        <input
          type="text"
          aria-label="Filter chat channels and direct messages"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Jump to a channel or direct message..."
          className="mt-2 w-full rounded-[8px] border border-hairline bg-surface-subtle px-3 py-1.5 text-[13px] text-ink outline-none placeholder:text-ink-muted focus:border-hairline-strong"
        />
      </div>
      <div className="max-h-[300px] space-y-1 overflow-y-auto p-2">
        {matchedDms.map((dm) => (
          <button
            key={dm.id}
            type="button"
            onClick={() => props.onPick(dm.id)}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] hover:bg-surface-hover"
          >
            <AvatarBadge initials={dm.initials} tint={dm.tint} avatarUrl={dm.avatarUrl} size="sm" />
            <span className="truncate font-medium text-ink">{dm.name}</span>
            <span className="ml-auto shrink-0 text-[11.5px] text-ink-muted">DM</span>
          </button>
        ))}
        {matchedChs.map((ch) => (
          <button
            key={ch.id}
            type="button"
            onClick={() => props.onPick(ch.id)}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] hover:bg-surface-hover"
          >
            <ChannelEmblem channelId={ch.id} size="sm" />
            <span className="truncate font-medium text-ink">#{ch.name}</span>
            <span className="ml-auto shrink-0 text-[11.5px] text-ink-muted">
              {ch.workspaceName}
            </span>
          </button>
        ))}
        {matchedDms.length === 0 && matchedChs.length === 0 && (
          <div className="px-3 py-6 text-center text-[12.5px] text-ink-muted">
            No matching chat conversations.
          </div>
        )}
      </div>
    </OverlayShell>
  );
}
