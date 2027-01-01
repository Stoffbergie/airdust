import { type ReactNode, useState } from "react";

import { labelRecipients } from "@airdust/shared/mail/mailRecipients";

import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { MailThreadDetail } from "../../../workspace/workspaceTypes.ts";
import { findClientLogo } from "../../agents/agentAccess.ts";
import { discardOutboxWithUndo } from "../../outbox/networkActions.ts";
import { MailEntry } from "../message/MailEntry.tsx";
import { describeTypedRecipients } from "../message/mailPeople.ts";
import {
  describeHeldMail,
  type HeldState,
  LOOKING_FOR_ANSWERS,
  SEND_LABELS,
} from "./heldMailActions.ts";

/** What can be done with a queued or unsent reply. */
export interface StagedReplyActions {
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  /** Whether there are more accounts, so that a reply has to say which one it goes out from. */
  readonly hasMoreAccounts: boolean;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onSendHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEditHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
}

type StagedReply = MailThreadDetail["stagedReplies"][number];

interface StagedReplyProps {
  readonly inboxId: string;
  readonly threadSubject: string;
  readonly reply: StagedReply;
  readonly actions: StagedReplyActions;
}

function initialsOf(label: string): string {
  const words = label.split(/[\s@._-]+/).filter((word) => word !== "");
  const [first = "", second = ""] = words;
  const initials = second === "" ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`;
  return initials.toUpperCase() || "ME";
}

function isHeld(state: string | undefined): state is HeldState {
  return state !== undefined && Object.hasOwn(SEND_LABELS, state);
}

/** Whether a reply still waits here, for a connection, for Mail or to be looked at first. */
function isWaitingHere(reply: StagedReply, isOffline: boolean): boolean {
  return reply.outboxState === "pending_undo" && (isOffline || reply.reason !== undefined);
}

function waitsForNetwork(reply: StagedReply, isOffline: boolean): boolean {
  return (
    reply.outboxState === "pending_undo" && (isOffline || reply.reason === "waiting_for_network")
  );
}

function ReplyButton(props: {
  readonly onClick: () => void;
  readonly busy?: boolean | undefined;
  readonly children: ReactNode;
}) {
  const isBusy = props.busy === true;
  return (
    <button
      type="button"
      aria-disabled={isBusy || undefined}
      onClick={() => {
        if (!isBusy) props.onClick();
      }}
      className={`airdust-press h-8 rounded-[9px] px-3.5 text-[14px] font-medium ${
        isBusy
          ? "cursor-default text-ink-muted"
          : "cursor-pointer text-ink-secondary hover:bg-surface-selected hover:text-ink"
      }`}
    >
      {props.children}
    </button>
  );
}

function StagedReplyButtons({ inboxId, threadSubject, reply, actions }: StagedReplyProps) {
  const [busy, setBusy] = useState(false);
  const runDiscard = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await discardOutboxWithUndo({ id: reply.id, title: reply.subject || threadSubject });
    } finally {
      setBusy(false);
    }
  };
  if (isWaitingHere(reply, actions.isOffline)) {
    return (
      <>
        {reply.mayHaveBeenSent !== true && (
          <ReplyButton busy={busy} onClick={() => actions.onCancelOutbox(reply.id, inboxId)}>
            Edit
          </ReplyButton>
        )}
        <ReplyButton busy={busy} onClick={() => void runDiscard()}>
          Cancel
        </ReplyButton>
        {reply.reason === LOOKING_FOR_ANSWERS && (
          <ReplyButton busy={busy} onClick={() => actions.onSendHeldMail(reply.id, inboxId)}>
            Send anyway
          </ReplyButton>
        )}
      </>
    );
  }
  if (!isHeld(reply.outboxState)) return null;
  return (
    <>
      <ReplyButton onClick={() => actions.onEditHeldMail(reply.id, inboxId)}>Edit</ReplyButton>
      {actions.allowSend ? (
        <ReplyButton key="send" onClick={() => actions.onSendHeldMail(reply.id, inboxId)}>
          {SEND_LABELS[reply.outboxState]}
        </ReplyButton>
      ) : (
        <ReplyButton key="enable-send" onClick={actions.onEnableSend}>
          Enable sending…
        </ReplyButton>
      )}
    </>
  );
}

function describeRoute(reply: StagedReply, hasMoreAccounts: boolean): string {
  const parts = [
    reply.to !== "" ? describeTypedRecipients(reply.to) : "",
    reply.cc !== "" ? `cc ${describeTypedRecipients(reply.cc).slice(3)}` : "",
    reply.bcc !== "" ? `bcc ${describeTypedRecipients(reply.bcc).slice(3)}` : "",
    hasMoreAccounts ? `via ${reply.account}` : "",
  ];
  return parts.filter((part) => part !== "").join(" · ");
}

function isEditedSubject(subject: string | undefined, threadSubject: string): boolean {
  if (subject === undefined || subject.length === 0) return false;
  const replySubject = /^re:/i.test(threadSubject) ? threadSubject : `Re: ${threadSubject}`;
  return subject !== threadSubject && subject !== replySubject;
}

/** Which agent wrote a reply that goes out without having been approved. */
function WrittenBy({ name }: { readonly name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 self-center text-[13px] leading-5 text-ink-muted">
      <SourceBrandIcon kind={findClientLogo(name)} size={14} />
      <span className="truncate">Written by {name}</span>
    </span>
  );
}

function StagedReplyEntry(props: StagedReplyProps) {
  const { reply, actions } = props;
  const route = describeRoute(reply, actions.hasMoreAccounts);
  const hasEditedSubject = isEditedSubject(reply.subject, props.threadSubject);
  const isHeldByNetwork = waitsForNetwork(reply, actions.isOffline);
  const problem = isHeldByNetwork ? undefined : describeHeldMail(reply.outboxState, reply.reason);
  return (
    <MailEntry
      id={reply.id}
      face={{
        initials: initialsOf(reply.author),
        tint: "e",
        avatarUrl: reply.avatarUrl,
        senderEmail: reply.account,
        isOwn: true,
      }}
      name="You"
      writer={reply.sentBy !== undefined && <WrittenBy name={reply.sentBy} />}
      when={isHeldByNetwork ? "Waiting to send" : reply.time}
      recipients={
        route !== "" && (
          <p
            title={labelRecipients(reply)}
            className="truncate text-[13px] leading-[22px] text-ink-muted"
          >
            {route}
          </p>
        )
      }
    >
      {hasEditedSubject && (
        <p className="mb-0.5 text-[13px] font-medium text-ink-secondary">{reply.subject}</p>
      )}
      <p className="text-[15px] leading-6 tracking-[-0.003em] whitespace-pre-wrap text-ink">
        {reply.body}
      </p>
      {problem !== undefined && (
        <p
          className={`mt-1.5 text-[13px] ${reply.outboxState === "pending_undo" ? "text-ink-muted" : "text-danger"}`}
        >
          {problem}
        </p>
      )}
      <div className="mt-3 -ml-3.5 flex gap-1.5 empty:hidden">
        <StagedReplyButtons {...props} />
      </div>
    </MailEntry>
  );
}

/** Replies that wait to go out or were not sent, in the shape of the mails they follow. */
export function MailStagedReplies(props: {
  readonly inboxId: string;
  readonly threadSubject: string;
  readonly replies: ReadonlyArray<StagedReply>;
  readonly actions: StagedReplyActions;
}) {
  return props.replies.map((reply) => (
    <StagedReplyEntry
      key={reply.id}
      inboxId={props.inboxId}
      threadSubject={props.threadSubject}
      reply={reply}
      actions={props.actions}
    />
  ));
}
