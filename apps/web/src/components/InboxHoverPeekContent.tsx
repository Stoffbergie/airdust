import type { HoverPeekView } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

interface InboxHoverPeekContentProps {
  readonly peek: HoverPeekView | undefined;
  readonly fallbackTitle: string;
  readonly fallbackSnippet: string;
}

function PeekBodySection({ peek }: { readonly peek: HoverPeekView }) {
  if (peek.kind === "calendar" && peek.overlapLabel !== undefined) {
    return (
      <div className="flex flex-col gap-1.5 rounded-[8px] bg-surface-subtle p-2">
        <OverlapCue label={peek.overlapLabel} compact />
        {peek.openSlotLabel !== undefined && (
          <span className="text-[11.5px] text-ink-secondary">
            Open slot: <strong className="font-semibold text-ink">{peek.openSlotLabel}</strong>
          </span>
        )}
      </div>
    );
  }
  if (peek.kind === "channel" && peek.chatPreviewLines !== undefined) {
    return (
      <div className="space-y-1.5 rounded-[8px] bg-surface-subtle p-2">
        {peek.chatPreviewLines.map((line) => (
          <div key={`${line.author}:${line.body.slice(0, 24)}`} className="flex items-start gap-2">
            <AvatarBadge
              initials={line.initials}
              tint={line.tint}
              avatarUrl={line.avatarUrl}
              size="sm"
            />
            <p className="line-clamp-2 text-[12px] leading-[1.4] text-ink-secondary">
              <strong className="font-semibold text-ink">{line.author}: </strong>
              {line.body}
            </p>
          </div>
        ))}
      </div>
    );
  }
  if (peek.snippet === undefined) {
    return null;
  }
  return (
    <p className="line-clamp-3 text-[12.5px] leading-[1.45] text-ink-secondary">{peek.snippet}</p>
  );
}

/** Renders the Doop `01e` contextual Hover Peek Card for mail, chat, calendar, and agent draft rows. */
export function InboxHoverPeekContent({
  peek,
  fallbackTitle,
  fallbackSnippet,
}: InboxHoverPeekContentProps) {
  if (peek === undefined) {
    return (
      <div className="space-y-1.5">
        <div className="text-[13px] font-semibold text-ink">{fallbackTitle}</div>
        <p className="line-clamp-3 text-[12.5px] leading-[1.45] text-ink-secondary">
          {fallbackSnippet}
        </p>
      </div>
    );
  }

  const footerText = peek.attachmentSummary ?? peek.footerMeta ?? peek.draftRef;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <span className="truncate font-medium">{peek.headerLabel}</span>
        <span className="shrink-0 tabular-nums">{peek.timeLabel}</span>
      </div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-semibold text-ink">{peek.title}</div>
          {peek.subtitle !== undefined && (
            <div className="mt-0.5 truncate text-[12px] text-ink-muted">{peek.subtitle}</div>
          )}
        </div>
        {peek.unreadBadge !== undefined && (
          <span className="shrink-0 rounded-full bg-surface-selected px-2 py-0.5 text-[10.5px] font-semibold text-ink">
            {peek.unreadBadge}
          </span>
        )}
      </div>
      <PeekBodySection peek={peek} />
      {footerText !== undefined && (
        <div className="flex items-center justify-between gap-2 border-t border-hairline pt-2 text-[11.5px] text-ink-muted">
          <span className="truncate">{footerText}</span>
          {peek.draftRef !== undefined && (
            <span className="shrink-0 font-mono text-[10.5px] text-ink-secondary">
              {peek.draftRef}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
