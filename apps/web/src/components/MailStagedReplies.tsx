import { ShieldOff, Undo2 } from "lucide-react";
import type { ReactNode } from "react";

import {
  describeHeldMail,
  type HeldState,
  LOOKING_FOR_ANSWERS,
  SEND_LABELS,
} from "../lib/heldMailActions.ts";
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

/** What can be done with a queued or unsent reply. */
export interface StagedReplyActions {
  readonly allowSend: boolean;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onSendHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEditHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
}

type StagedReply = MailThreadDetail["stagedReplies"][number];

function isHeld(state: string | undefined): state is HeldState {
  return state !== undefined && Object.hasOwn(SEND_LABELS, state);
}

function ReplyButton(props: { readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-hairline px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:border-hairline-strong hover:text-ink"
    >
      {props.children}
    </button>
  );
}

function StagedReplyButtons(
  props: StagedReplyActions & { readonly inboxId: string; readonly reply: StagedReply },
) {
  const { inboxId, reply } = props;
  if (reply.outboxState === "pending_undo") {
    return (
      <>
        <ReplyButton onClick={() => props.onCancelOutbox(reply.id, inboxId)}>
          <Undo2 size={10.5} aria-hidden="true" />
          <span>Cancel</span>
        </ReplyButton>
        {reply.reason === LOOKING_FOR_ANSWERS && (
          <ReplyButton onClick={() => props.onSendHeldMail(reply.id, inboxId)}>
            Send anyway
          </ReplyButton>
        )}
      </>
    );
  }
  if (!isHeld(reply.outboxState)) return null;
  return (
    <>
      <ReplyButton onClick={() => props.onEditHeldMail(reply.id, inboxId)}>Edit</ReplyButton>
      {props.allowSend ? (
        <ReplyButton key="send" onClick={() => props.onSendHeldMail(reply.id, inboxId)}>
          {SEND_LABELS[reply.outboxState]}
        </ReplyButton>
      ) : (
        <ReplyButton key="enable-send" onClick={props.onEnableSend}>
          <ShieldOff size={10.5} aria-hidden="true" />
          <span>Enable sending…</span>
        </ReplyButton>
      )}
    </>
  );
}

function StagedReplyRow(
  props: StagedReplyActions & { readonly inboxId: string; readonly reply: StagedReply },
) {
  const { reply } = props;
  const problem = describeHeldMail(reply.outboxState, reply.reason);
  const metaText =
    reply.recipients !== undefined
      ? `to ${reply.recipients} · via ${reply.account}`
      : `via ${reply.account}`;
  return (
    <div className="mt-6 border-t border-hairline pt-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <AvatarBadge
            initials={initialsOf(reply.author)}
            tint="e"
            senderEmail={reply.account}
            size="sm"
          />
          <span className="min-w-0 truncate text-[13.5px] font-semibold text-ink">
            {reply.author}
          </span>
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
          <StagedReplyButtons {...props} />
          <span className="rounded-[5px] bg-surface-selected px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
            {reply.time}
          </span>
        </div>
      </div>
      <p className="mt-2.5 text-[14.5px] leading-[1.6] whitespace-pre-wrap text-ink">
        {reply.body}
      </p>
      {problem !== undefined && <p className="mt-2 text-[12.5px] text-danger">{problem}</p>}
    </div>
  );
}

/** Renders queued and unsent replies with their account, what went wrong, and what can be done. */
export function MailStagedReplies(
  props: StagedReplyActions & {
    readonly inboxId: string;
    readonly replies: ReadonlyArray<StagedReply>;
  },
) {
  const { replies, ...actions } = props;
  return (
    <>
      {replies.map((reply) => (
        <StagedReplyRow key={reply.id} reply={reply} {...actions} />
      ))}
    </>
  );
}
