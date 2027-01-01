import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { JumpTo } from "../../../workspace/workspaceTypes.ts";
import { useRelatedItems } from "./useRelatedItems.ts";

/** What the people in a meeting wrote about it, and notes on it. Left out when nothing fits. */
export function MeetingRelated(props: {
  readonly inviteId: string;
  readonly revision: number;
  readonly onJumpTo: JumpTo;
}) {
  const items = useRelatedItems(props.inviteId, props.revision);
  if (items.length === 0) return null;
  return (
    <section
      aria-label="Worth a look first"
      className="mt-8 animate-[airdust-appear_160ms_ease-out] first:mt-0"
    >
      <h3 className="mb-2 text-[14px] font-medium text-ink-muted">Worth a look first</h3>
      <div className="-mx-2">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.text}
            onClick={() =>
              props.onJumpTo(item.targetSection, item.targetId, item.channelId, item.threadParentId)
            }
            className="flex w-full cursor-pointer items-center gap-3 rounded-[10px] p-2 text-left text-[14px] leading-5 text-ink hover:bg-ink/5"
          >
            {item.author === undefined ? (
              <SourceBrandIcon kind="notes" size={28} />
            ) : (
              <AvatarBadge {...item.author} />
            )}
            <span className="min-w-0 flex-1 truncate">
              {item.author !== undefined && <span className="sr-only">{item.author.name}: </span>}
              {item.text}
            </span>
            <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{item.detail}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
