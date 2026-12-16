import { toast } from "@ui-sdk/react/toast";
import { X } from "lucide-react";
import { useRef, useState } from "react";

import { LAUNCH_THREAD_REPLIES } from "../lib/mockChatData.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

export function ChatThreadDrawer({ onClose }: { readonly onClose: () => void }) {
  const [replies, setReplies] = useState<ReadonlyArray<ChatEntry>>(LAUNCH_THREAD_REPLIES);
  const [replyText, setReplyText] = useState("");
  const nextId = useRef(0);

  const handleSend = () => {
    const trimmed = replyText.trim();
    if (trimmed.length === 0) {
      return;
    }
    nextId.current += 1;
    setReplies((prev) => [
      ...prev,
      {
        id: `tr-${String(nextId.current)}`,
        author: "You",
        initials: "DB",
        tint: "e",
        time: "Just now",
        body: trimmed,
      },
    ]);
    setReplyText("");
    toast("Replied in thread");
  };

  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-hairline bg-surface-subtle">
      <header className="flex h-[50px] shrink-0 items-center justify-between border-b border-hairline px-5">
        <span className="text-[14px] font-semibold text-ink">
          Thread · {String(replies.length)} replies
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread"
          className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {replies.map((reply) => (
          <div key={reply.id} className="flex items-start gap-2.5">
            <AvatarBadge
              initials={reply.initials}
              tint={reply.tint}
              avatarUrl={reply.avatarUrl}
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[13px] font-semibold text-ink">{reply.author}</span>
                <span className="text-[11.5px] text-ink-muted tabular-nums">{reply.time}</span>
              </div>
              <p className="mt-0.5 text-[13.5px] leading-[1.5] text-ink-secondary">{reply.body}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-hairline p-3.5">
        <input
          type="text"
          value={replyText}
          onChange={(event) => setReplyText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              handleSend();
            }
          }}
          aria-label="Reply in thread"
          placeholder="Reply in thread..."
          className="w-full rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3 py-2 text-[13px] text-ink outline-none focus:border-ink/40"
        />
      </div>
    </aside>
  );
}
