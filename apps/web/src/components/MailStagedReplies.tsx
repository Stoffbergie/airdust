import { ShieldOff, Undo2 } from "lucide-react";

import type { MailThreadDetail } from "../lib/workspaceTypes.ts";
import { MailSenderDetailsPopover } from "./MailSenderDetailsPopover.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

function initialsOf(label: string): string {
  const clean = label.trim();
  const words = clean.split(/[\s@._-]+/).filter((w) => w.length > 0);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || "ME";
}

function StagedReplyRow(props: {
  readonly inboxId: string;
  readonly reply: MailThreadDetail["stagedReplies"][number];
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
}) {
  const { reply } = props;
  const canCancel =
    reply.outboxState === undefined ||
    reply.outboxState === "staged" ||
    reply.outboxState === "pending_undo";
  const metaText =
    reply.recipients !== undefined
      ? `to ${reply.recipients} · via ${reply.account}`
      : `via ${reply.account}`;
  return (
    <div className="mt-6 border-t border-hairline pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <AvatarBadge
            initials={initialsOf(reply.author)}
            tint="e"
            senderEmail={reply.account}
            size="sm"
          />
          <span className="truncate text-[13.5px] font-semibold text-ink">{reply.author}</span>
          <MailSenderDetailsPopover
            fromName={reply.author}
            fromEmail={reply.account}
            toList={reply.recipients !== undefined ? [reply.recipients] : []}
            accountLabel={reply.account}
            dateLabel={reply.time}
            trigger={<span className="truncate text-[12px] text-ink-muted">{metaText}</span>}
          />
        </div>
        <div className="inline-flex shrink-0 items-center gap-1.5">
          {reply.stagedNoSend && (
            <button
              type="button"
              onClick={props.onEnableSend}
              className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-hairline bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink hover:border-hairline-strong"
            >
              <ShieldOff size={10.5} aria-hidden="true" />
              <span>Enable sending…</span>
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              onClick={() => props.onCancelOutbox(reply.id, props.inboxId)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-hairline px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:border-hairline-strong hover:text-ink"
            >
              <Undo2 size={10.5} aria-hidden="true" />
              <span>Cancel</span>
            </button>
          )}
          <span className="rounded-[5px] bg-surface-selected px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
            {reply.time}
          </span>
        </div>
      </div>
      <p className="mt-2.5 text-[14.5px] leading-[1.6] whitespace-pre-wrap text-ink">
        {reply.body}
      </p>
    </div>
  );
}

/**
 * Renders queued/staged user replies with real account identity, domain icon, and Cancel/Enable
 * controls.
 */
export function MailStagedReplies(props: {
  readonly inboxId: string;
  readonly replies: MailThreadDetail["stagedReplies"];
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
}) {
  return (
    <>
      {props.replies.map((reply) => (
        <StagedReplyRow
          key={reply.id}
          inboxId={props.inboxId}
          reply={reply}
          onCancelOutbox={props.onCancelOutbox}
          onEnableSend={props.onEnableSend}
        />
      ))}
    </>
  );
}
