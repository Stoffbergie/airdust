import { Clock, Paperclip } from "lucide-react";
import { useState } from "react";

import type { HeldReplyView, OutboxItemView } from "@airdust/contracts";

import { discardOutboxWithUndo, formatSyncedTime } from "../lib/networkActions.ts";
import { sendFromOutbox } from "../lib/outboxLabels.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

function firstName(sender: string): string {
  const clean = sender.trim();
  const [first] = clean.split(/[\s@]+/);
  return first && first.length > 0 ? first : "Someone";
}

function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/[\s@._-]+/)
    .filter((word) => word.length > 0);
  if (words.length >= 2) return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "?";
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentChips(props: {
  readonly files: ReadonlyArray<{ readonly name: string; readonly sizeBytes?: number | undefined }>;
}) {
  if (props.files.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {props.files.map((file) => (
        <span
          key={file.name}
          className="inline-flex max-w-full items-center gap-2 rounded-[8px] border border-hairline bg-surface-subtle px-2.5 py-1.5 text-[13px] text-ink"
        >
          <Paperclip size={14} className="shrink-0 text-ink-muted" />
          <span className="min-w-0 font-medium [overflow-wrap:anywhere] break-words">
            {file.name}
          </span>
          {file.sizeBytes !== undefined && file.sizeBytes > 0 && (
            <span className="shrink-0 text-[12px] text-ink-muted">
              {formatSize(file.sizeBytes)}
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

function HeldReplyActions(props: {
  readonly busy: boolean;
  readonly allowSend: boolean;
  readonly onEdit: () => void;
  readonly onSend: () => void;
  readonly onEnableSend: () => void;
  readonly onDiscard: () => void;
}) {
  return (
    <div className="mt-4 ml-[48px] flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={props.busy}
        onClick={props.onEdit}
        className="airdust-press inline-flex h-[34px] cursor-pointer items-center justify-center rounded-full bg-accent px-4 text-[13.5px] font-semibold text-accent-fg enabled:hover:bg-accent-deep disabled:opacity-50"
      >
        Edit reply
      </button>
      {props.allowSend ? (
        <button
          type="button"
          disabled={props.busy}
          onClick={props.onSend}
          className="cursor-pointer rounded-[8px] px-3 py-1.5 text-[13.5px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
        >
          Send as it is
        </button>
      ) : (
        <button
          type="button"
          disabled={props.busy}
          onClick={props.onEnableSend}
          className="cursor-pointer rounded-[8px] px-3 py-1.5 text-[13.5px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
        >
          Turn on sending
        </button>
      )}
      <button
        type="button"
        disabled={props.busy}
        onClick={props.onDiscard}
        className="cursor-pointer rounded-[8px] px-3 py-1.5 text-[13.5px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
      >
        Don’t send
      </button>
    </div>
  );
}

function HeldReplyCard(props: {
  readonly entry: HeldReplyView;
  readonly allowSend: boolean;
  readonly onEnableSend: () => void;
  readonly onEditReply: (item: OutboxItemView) => void;
  readonly onCancelOutbox: (item: OutboxItemView) => void;
}) {
  const { entry, allowSend, onEnableSend, onEditReply, onCancelOutbox } = props;
  const { reply, answer } = entry;
  const [busy, setBusy] = useState(false);

  const runBusy = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="border-b border-hairline pb-6">
      <h3 className="mb-4 text-[13px] font-medium text-ink-muted">
        {firstName(answer.sender)} wrote again before yours went out
      </h3>
      <article className="flex items-start gap-3">
        <AvatarBadge initials={initialsOf(answer.sender)} tint="a" size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-ink">{answer.sender}</span>
            <span className="text-[12.5px] text-ink-muted tabular-nums">
              {formatSyncedTime(answer.writtenAt) ?? ""}
            </span>
          </div>
          <p className="mt-1 text-[14.5px] leading-[1.55] [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-ink">
            {answer.text}
          </p>
          <AttachmentChips files={answer.files} />
        </div>
      </article>
      <article className="mt-4 flex items-start gap-3">
        <AvatarBadge initials="YO" tint="e" size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-ink">You</span>
            <span className="inline-flex items-center gap-1 text-[12.5px] text-ink-muted">
              <Clock size={13} strokeWidth={2.1} aria-hidden="true" />
              <span>Not sent</span>
            </span>
          </div>
          {reply.text.length > 0 && (
            <p className="mt-1 text-[14.5px] leading-[1.55] [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-ink">
              {reply.text}
            </p>
          )}
          <AttachmentChips files={reply.fileNames.map((name) => ({ name }))} />
        </div>
      </article>
      <HeldReplyActions
        busy={busy}
        allowSend={allowSend}
        onEdit={() => onEditReply(reply)}
        onSend={() => void runBusy(() => sendFromOutbox(reply.id, () => onCancelOutbox(reply)))}
        onEnableSend={onEnableSend}
        onDiscard={() => void runBusy(() => discardOutboxWithUndo(reply.id))}
      />
    </section>
  );
}

/** Held replies where the other person answered while Airdust was offline. */
export function BackOnlineHeldSection(props: {
  readonly held: ReadonlyArray<HeldReplyView>;
  readonly allowSend: boolean;
  readonly onEnableSend: () => void;
  readonly onEditReply: (item: OutboxItemView) => void;
  readonly onCancelOutbox: (item: OutboxItemView) => void;
}) {
  if (props.held.length === 0) return null;
  return (
    <div className="flex flex-col gap-6">
      {props.held.map((entry) => (
        <HeldReplyCard
          key={entry.reply.id}
          entry={entry}
          allowSend={props.allowSend}
          onEnableSend={props.onEnableSend}
          onEditReply={props.onEditReply}
          onCancelOutbox={props.onCancelOutbox}
        />
      ))}
    </div>
  );
}
